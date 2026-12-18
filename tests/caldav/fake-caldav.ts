/**
 * 内存版 CalDAV 假服务器:绑定 127.0.0.1 临时端口,模拟 iCloud CalDAV 的
 * 发现(/.well-known → principal → calendar-home-set)、PROPFIND 集合列表、
 * REPORT(calendar-query 含 time-range / calendar-multiget)、PUT(If-None-Match /
 * If-Match)与 DELETE(If-Match)。无真实网络、无真实凭证。
 *
 * 用法:`const server = await startFakeCaldav()`,然后把 `server.fetchImpl`
 * 传给 createCaldavClient(它会把 https://caldav.icloud.com 的请求改写进本机端口)。
 * fixture 可改:`server.calendars` / `server.putObject(...)` / `server.wellKnownLocation`
 * / `server.redirectRootTo` / `server.hang`。
 *
 * 已知简化:time-range 匹配用 ical.js 做了 RRULE 展开(DAILY/WEEKLY 等常见规则),
 * 但不实现 iCloud 的全部过滤语义;PROPFIND 不解析请求体,按路径+Depth 返回固定属性集。
 */
import http from "node:http";
import type { AddressInfo } from "node:net";
import ICAL from "ical.js";

const CRLF = "\r\n";
const PRINCIPAL_PATH = "/123456789/principal/";
const HOME_PATH = "/123456789/calendars/";
const ICLOUD_ORIGIN = "https://caldav.icloud.com";

export interface FakeCalendarObject {
  filename: string;
  ics: string;
  etag: string;
}

export interface FakeCalendar {
  id: string;
  displayName: string;
  components: string[];
  ctag: string;
  syncToken: string;
  objects: Map<string, FakeCalendarObject>;
}

export interface FakeRequest {
  method: string;
  path: string;
  authorization: string | null;
  ifMatch: string | null;
  ifNoneMatch: string | null;
}

export interface FakeCaldavServer {
  /** 本机监听地址,例如 http://127.0.0.1:51234 */
  url: string;
  /** 传给 createCaldavClient 的 fetch 实现:把 iCloud 域名改写到本机端口,其余拒绝。 */
  fetchImpl: typeof fetch;
  username: string;
  password: string;
  calendars: FakeCalendar[];
  /** 已收到的请求(按时间顺序),供断言鉴权头等。 */
  requests: FakeRequest[];
  /** /.well-known/caldav 的 301 目标,默认 "/"(同域相对跳转)。 */
  wellKnownLocation: string;
  /** 设置后,对根路径 / 的 PROPFIND/GET 一律 301 到该地址(用于测试非 Apple 域重定向拒绝)。 */
  redirectRootTo: string | null;
  /** true 时所有请求永不响应(用于超时测试)。 */
  hang: boolean;
  calendar(id: string): FakeCalendar | undefined;
  /** 直接写入/替换一个对象(会自动生成 etag),返回新 etag。 */
  putObject(calendarId: string, filename: string, ics: string): string;
  getObject(calendarId: string, filename: string): FakeCalendarObject | undefined;
  close(): Promise<void>;
}

const wrapCal = (...lines: string[]) =>
  ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Fake//CalDAV//CN", ...lines, "END:VCALENDAR"].join(CRLF) + CRLF;

/** 默认 fixture:两个事件日历(工作/家庭)+ 一个提醒列表;含每日重复事件(带一个改期实例)、UTC 定时事件、未完成与已完成提醒。 */
export function defaultFixtures(): FakeCalendar[] {
  const mk = (id: string, displayName: string, components: string[]): FakeCalendar => ({
    id,
    displayName,
    components,
    ctag: `"ctag-${id}-1"`,
    syncToken: `"sync-${id}-1"`,
    objects: new Map(),
  });
  const work = mk("work", "工作", ["VEVENT"]);
  work.objects.set("standup.ics", {
    filename: "standup.ics",
    etag: "\"etag-standup-1\"",
    ics: wrapCal(
      "BEGIN:VEVENT",
      "UID:standup-1",
      "DTSTAMP:20260901T000000Z",
      "DTSTART;TZID=Asia/Shanghai:20260907T093000",
      "DTEND;TZID=Asia/Shanghai:20260907T100000",
      "RRULE:FREQ=DAILY",
      "SUMMARY:每日站会",
      "END:VEVENT",
      "BEGIN:VEVENT",
      "UID:standup-1",
      "RECURRENCE-ID;TZID=Asia/Shanghai:20260909T093000",
      "DTSTAMP:20260901T000000Z",
      "DTSTART;TZID=Asia/Shanghai:20260909T140000",
      "DTEND;TZID=Asia/Shanghai:20260909T143000",
      "SUMMARY:每日站会(改期)",
      "END:VEVENT",
    ),
  });
  work.objects.set("dentist.ics", {
    filename: "dentist.ics",
    etag: "\"etag-dentist-1\"",
    ics: wrapCal(
      "BEGIN:VEVENT",
      "UID:dentist-1",
      "DTSTAMP:20260901T000000Z",
      "DTSTART:20260912T020000Z",
      "DTEND:20260912T030000Z",
      "SUMMARY:看牙医",
      "END:VEVENT",
    ),
  });
  const home = mk("home", "家庭", ["VEVENT"]);
  const reminders = mk("reminders", "提醒事项", ["VTODO"]);
  reminders.objects.set("buy-milk.ics", {
    filename: "buy-milk.ics",
    etag: "\"etag-milk-1\"",
    ics: wrapCal(
      "BEGIN:VTODO",
      "UID:buy-milk-1",
      "DTSTAMP:20260901T000000Z",
      "SUMMARY:买牛奶",
      "DUE;VALUE=DATE:20260912",
      "STATUS:NEEDS-ACTION",
      "END:VTODO",
    ),
  });
  reminders.objects.set("done-taxes.ics", {
    filename: "done-taxes.ics",
    etag: "\"etag-taxes-1\"",
    ics: wrapCal(
      "BEGIN:VTODO",
      "UID:done-taxes-1",
      "DTSTAMP:20260901T000000Z",
      "SUMMARY:报税",
      "DUE;VALUE=DATE:20260901",
      "STATUS:COMPLETED",
      "COMPLETED:20260901T120000Z",
      "END:VTODO",
    ),
  });
  return [work, home, reminders];
}

function escapeXml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** 把 ICAL.Time 换算成绝对毫秒:UTC 直接用值;floating/带 TZID 的墙钟按 +08:00 计。 */
function instantMs(t: InstanceType<typeof ICAL.Time>): number {
  if (t.zone && t.zone.tzid === "UTC") return t.toJSDate().getTime();
  const pad = (n: number) => String(n).padStart(2, "0");
  return Date.parse(
    `${t.year}-${pad(t.month)}-${pad(t.day)}T${pad(t.hour)}:${pad(t.minute)}:${pad(t.second)}+08:00`,
  );
}

/** VEVENT(含 RRULE 展开)是否与 [startMs, endMs) 有重叠;最多迭代 1000 个实例。 */
function eventOverlaps(ics: string, startMs: number, endMs: number): boolean {
  try {
    const comp = new ICAL.Component(ICAL.parse(ics));
    const vevent = comp.getFirstSubcomponent("vevent");
    if (!vevent) return false;
    const event = new ICAL.Event(vevent);
    if (!event.startDate) return false;
    const duration = event.duration;
    if (!event.isRecurring()) {
      const s = instantMs(event.startDate);
      const e = event.endDate ? instantMs(event.endDate) : s;
      return s < endMs && e >= startMs;
    }
    const expansion = new ICAL.RecurExpansion({ component: vevent, dtstart: event.startDate });
    let guard = 0;
    let next: InstanceType<typeof ICAL.Time> | null;
    while ((next = expansion.next()) && guard++ < 1000) {
      const s = instantMs(next);
      if (s >= endMs) break;
      const occEnd = next.clone();
      occEnd.addDuration(duration);
      if (instantMs(occEnd) >= startMs) return true;
    }
    return false;
  } catch {
    return false;
  }
}

/** time-range 属性形如 20260907T160000Z。 */
function parseBasicUtc(v: string): number {
  return Date.parse(`${v.slice(0, 4)}-${v.slice(4, 6)}-${v.slice(6, 8)}T${v.slice(9, 11)}:${v.slice(11, 13)}:${v.slice(13, 15)}Z`);
}

export async function startFakeCaldav(options?: {
  username?: string;
  password?: string;
  calendars?: FakeCalendar[];
}): Promise<FakeCaldavServer> {
  const username = options?.username ?? "user@example.com";
  const password = options?.password ?? "app-specific-password";
  const calendars = options?.calendars ?? defaultFixtures();
  const requests: FakeRequest[] = [];
  const sockets = new Set<import("node:net").Socket>();
  let etagSeq = 100;
  const nextEtag = () => `"etag-${++etagSeq}"`;

  const state = {
    url: "",
    username,
    password,
    calendars,
    requests,
    wellKnownLocation: "/",
    redirectRootTo: null as string | null,
    hang: false,
  };

  const multistatus = (responses: string[]) =>
    `<?xml version="1.0" encoding="utf-8"?>${CRLF}` +
    `<d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav" xmlns:cs="http://calendarserver.org/ns/" xmlns:ca="http://apple.com/ns/ical/">${CRLF}` +
    responses.join(CRLF) +
    `${CRLF}</d:multistatus>${CRLF}`;

  const propResponse = (href: string, propsInner: string) =>
    `<d:response><d:href>${escapeXml(href)}</d:href><d:propstat><d:prop>${propsInner}</d:prop>` +
    `<d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`;

  const sendXml = (res: http.ServerResponse, status: number, body: string, extra?: Record<string, string>) => {
    res.writeHead(status, { "content-type": "application/xml; charset=utf-8", ...extra });
    res.end(body);
  };

  const calendarPath = (cal: FakeCalendar) => `${HOME_PATH}${cal.id}/`;

  const findCalendar = (pathname: string) =>
    calendars.find((c) => pathname === calendarPath(c) || pathname.startsWith(calendarPath(c)));

  const handleReport = (pathname: string, body: string, res: http.ServerResponse) => {
    const cal = calendars.find((c) => pathname === calendarPath(c));
    if (!cal) {
      res.writeHead(404);
      res.end();
      return;
    }
    let objects: FakeCalendarObject[];
    if (body.includes("calendar-multiget")) {
      const hrefs = [...body.matchAll(/<d:href>([^<]+)<\/d:href>/g)].map((m) => m[1]);
      objects = hrefs
        .map((h) => {
          const filename = decodeURIComponent(h.split("/").pop() ?? "");
          return cal.objects.get(filename);
        })
        .filter((o): o is FakeCalendarObject => Boolean(o));
    } else {
      const compNames = [...body.matchAll(/comp-filter[^>]*name="([^"]+)"/g)].map((m) => m[1]);
      const target = compNames.find((n) => n !== "VCALENDAR") ?? null;
      const tr = /<[^>]*time-range[^>]*>/.exec(body)?.[0] ?? "";
      const startAttr = /start="([^"]+)"/.exec(tr)?.[1];
      const endAttr = /end="([^"]+)"/.exec(tr)?.[1];
      const startMs = startAttr ? parseBasicUtc(startAttr) : null;
      const endMs = endAttr ? parseBasicUtc(endAttr) : null;
      objects = [...cal.objects.values()].filter((o) => {
        if (target && !o.ics.includes(`BEGIN:${target}`)) return false;
        if (target === "VEVENT" && startMs !== null && endMs !== null) return eventOverlaps(o.ics, startMs, endMs);
        return true;
      });
    }
    const responses = objects.map((o) =>
      propResponse(
        `${calendarPath(cal)}${o.filename}`,
        `<d:getetag>${escapeXml(o.etag)}</d:getetag><c:calendar-data><![CDATA[${o.ics}]]></c:calendar-data>`,
      ),
    );
    sendXml(res, 207, multistatus(responses));
  };

  const handlePropfind = (pathname: string, res: http.ServerResponse) => {
    if (pathname === "/") {
      sendXml(res, 207, multistatus([
        propResponse("/", "<d:current-user-principal><d:href>/123456789/principal/</d:href></d:current-user-principal>"),
      ]));
      return;
    }
    if (pathname === PRINCIPAL_PATH) {
      sendXml(res, 207, multistatus([
        propResponse(PRINCIPAL_PATH, "<c:calendar-home-set><d:href>/123456789/calendars/</d:href></c:calendar-home-set>"),
      ]));
      return;
    }
    if (pathname === HOME_PATH) {
      const responses = [
        propResponse(HOME_PATH, "<d:resourcetype><d:collection/></d:resourcetype><d:displayname>calendars</d:displayname>"),
        ...calendars.map((c) =>
          propResponse(
            calendarPath(c),
            `<d:resourcetype><d:collection/><c:calendar/></d:resourcetype>` +
              `<d:displayname>${escapeXml(c.displayName)}</d:displayname>` +
              `<cs:getctag>${escapeXml(c.ctag)}</cs:getctag>` +
              `<d:sync-token>${escapeXml(c.syncToken)}</d:sync-token>` +
              `<c:supported-calendar-component-set>${c.components.map((n) => `<c:comp name="${n}"/>`).join("")}</c:supported-calendar-component-set>`,
          ),
        ),
      ];
      sendXml(res, 207, multistatus(responses));
      return;
    }
    const cal = calendars.find((c) => pathname === calendarPath(c));
    if (cal) {
      sendXml(res, 207, multistatus([
        propResponse(
          calendarPath(cal),
          `<d:resourcetype><d:collection/><c:calendar/></d:resourcetype>` +
            `<d:displayname>${escapeXml(cal.displayName)}</d:displayname>` +
            `<cs:getctag>${escapeXml(cal.ctag)}</cs:getctag>` +
            `<d:sync-token>${escapeXml(cal.syncToken)}</d:sync-token>` +
            `<d:supported-report-set>` +
            `<d:supported-report><d:report><c:calendar-query/></d:report></d:supported-report>` +
            `<d:supported-report><d:report><c:calendar-multiget/></d:report></d:supported-report>` +
            `<d:supported-report><d:report><d:sync-collection/></d:report></d:supported-report>` +
            `</d:supported-report-set>`,
        ),
      ]));
      return;
    }
    res.writeHead(404);
    res.end();
  };

  const bumpCtag = (cal: FakeCalendar) => {
    cal.ctag = `"ctag-${cal.id}-${++etagSeq}"`;
  };

  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const body = Buffer.concat(chunks).toString("utf8");
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      const pathname = url.pathname;
      requests.push({
        method: req.method ?? "",
        path: pathname,
        authorization: req.headers.authorization ?? null,
        ifMatch: req.headers["if-match"] ?? null,
        ifNoneMatch: req.headers["if-none-match"] ?? null,
      });
      if (state.hang) return; // 永不响应,交给客户端超时
      const expected = `Basic ${Buffer.from(`${username}:${password}`).toString("base64")}`;
      if (req.headers.authorization !== expected) {
        res.writeHead(401, { "www-authenticate": 'Basic realm="fake-caldav"' });
        res.end("Unauthorized");
        return;
      }
      const method = req.method ?? "";
      if (pathname === "/.well-known/caldav" && (method === "PROPFIND" || method === "GET")) {
        res.writeHead(301, { location: state.wellKnownLocation });
        res.end();
        return;
      }
      if (pathname === "/" && state.redirectRootTo) {
        res.writeHead(301, { location: state.redirectRootTo });
        res.end();
        return;
      }
      if (method === "GET") {
        res.writeHead(200, { "content-type": "text/plain" });
        res.end("fake-caldav");
        return;
      }
      if (method === "PROPFIND") {
        handlePropfind(pathname, res);
        return;
      }
      if (method === "REPORT") {
        handleReport(pathname, body, res);
        return;
      }
      if (method === "PUT") {
        const cal = findCalendar(pathname);
        const filename = cal ? decodeURIComponent(pathname.slice(calendarPath(cal).length)) : "";
        if (!cal || !filename || pathname === calendarPath(cal)) {
          res.writeHead(404);
          res.end();
          return;
        }
        const existing = cal.objects.get(filename);
        const ifNoneMatch = req.headers["if-none-match"];
        const ifMatch = req.headers["if-match"];
        if (ifNoneMatch === "*" && existing) {
          res.writeHead(412);
          res.end();
          return;
        }
        if (ifNoneMatch !== "*") {
          if (!existing) {
            res.writeHead(404);
            res.end();
            return;
          }
          if (ifMatch && ifMatch !== existing.etag) {
            res.writeHead(412);
            res.end();
            return;
          }
        }
        const etag = nextEtag();
        cal.objects.set(filename, { filename, ics: body, etag });
        bumpCtag(cal);
        res.writeHead(existing ? 200 : 201, { etag });
        res.end();
        return;
      }
      if (method === "DELETE") {
        const cal = findCalendar(pathname);
        const filename = cal ? decodeURIComponent(pathname.slice(calendarPath(cal).length)) : "";
        const existing = cal && filename ? cal.objects.get(filename) : undefined;
        if (!cal || !existing) {
          res.writeHead(404);
          res.end();
          return;
        }
        const ifMatch = req.headers["if-match"];
        if (ifMatch && ifMatch !== existing.etag) {
          res.writeHead(412);
          res.end();
          return;
        }
        cal.objects.delete(filename);
        bumpCtag(cal);
        res.writeHead(204);
        res.end();
        return;
      }
      res.writeHead(405);
      res.end();
    });
  });

  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  state.url = `http://127.0.0.1:${port}`;

  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const raw = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (!raw.startsWith(ICLOUD_ORIGIN)) {
      throw new TypeError(`fake-caldav: 拒绝非 iCloud 地址 ${raw}`);
    }
    return fetch(state.url + raw.slice(ICLOUD_ORIGIN.length), init);
  }) as typeof fetch;

  return {
    ...state,
    get wellKnownLocation() {
      return state.wellKnownLocation;
    },
    set wellKnownLocation(v: string) {
      state.wellKnownLocation = v;
    },
    get redirectRootTo() {
      return state.redirectRootTo;
    },
    set redirectRootTo(v: string | null) {
      state.redirectRootTo = v;
    },
    get hang() {
      return state.hang;
    },
    set hang(v: boolean) {
      state.hang = v;
    },
    url: state.url,
    fetchImpl,
    calendar(id: string) {
      return calendars.find((c) => c.id === id);
    },
    putObject(calendarId: string, filename: string, ics: string) {
      const cal = calendars.find((c) => c.id === calendarId);
      if (!cal) throw new Error(`fake-caldav: 未知日历 ${calendarId}`);
      const etag = nextEtag();
      cal.objects.set(filename, { filename, ics, etag });
      bumpCtag(cal);
      return etag;
    },
    getObject(calendarId: string, filename: string) {
      return calendars.find((c) => c.id === calendarId)?.objects.get(filename);
    },
    close() {
      for (const s of sockets) s.destroy();
      return new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve())),
      );
    },
  };
}
