/**
 * iCloud CalDAV 客户端:tsdav 的薄封装。
 * - 固定 https://caldav.icloud.com,Basic 鉴权(Apple ID + app-specific password)。
 * - 所有请求经 guardedFetch:默认 20s 超时;3xx 仅在目标为 Apple 域时跟随;401/403→auth、412→conflict、其余 4xx/5xx→protocol、传输/超时→network。
 * - 重复事件在 fetchEvents 内用 ical.js 按 [from, to](上海日历日,含两端)展开,实例 href 为 `${href}#${recurrenceId}`(recurrenceId = 实例的上海日期)。
 */
import ICAL from "ical.js";
import { createDAVClient } from "tsdav";
import { parseCalendarObject, type RemoteItem } from "./ical";
import { fromShanghai } from "./time";

export interface CaldavCollection {
  url: string;
  displayName: string;
  kind: "event" | "todo";
  ctag: string | null;
  syncToken: string | null;
}

export interface CaldavClient {
  listCollections(): Promise<CaldavCollection[]>;
  fetchEvents(c: CaldavCollection, from: string, to: string): Promise<RemoteItem[]>;
  createObject(c: CaldavCollection, ics: string, uid: string): Promise<{ href: string; etag: string }>;
  /** 按对象 href 取回当前 ICS 与 etag(用于打补丁与 412 重试);不存在返回 null。 */
  getObject(href: string): Promise<{ ics: string; etag: string } | null>;
  updateObject(href: string, ics: string, etag: string): Promise<string>;
  deleteObject(href: string, etag: string): Promise<void>;
}

export type CaldavErrorKind = "auth" | "network" | "protocol" | "conflict";

export class CaldavError extends Error {
  readonly kind: CaldavErrorKind;
  constructor(kind: CaldavErrorKind, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "CaldavError";
    this.kind = kind;
  }
}

const ICLOUD_CALDAV_URL = "https://caldav.icloud.com";
const DEFAULT_TIMEOUT_MS = 20_000;
const MAX_REDIRECTS = 5;
const APPLE_HOST_SUFFIXES = [".icloud.com", ".apple.com", ".me.com", ".icloud.com.cn"];

function isAppleHost(hostname: string): boolean {
  return APPLE_HOST_SUFFIXES.some((s) => hostname === s.slice(1) || hostname.endsWith(s));
}

function describeCause(err: unknown): string {
  // undici 的 TypeError("fetch failed") 把真实原因埋在 cause 链里(如 UND_ERR_SOCKET/ENOTFOUND),逐层带上
  const parts: string[] = [];
  let cur: unknown = err;
  for (let depth = 0; cur instanceof Error && depth < 4; depth++) {
    const code = (cur as { code?: unknown }).code;
    parts.push(`${cur.message}${typeof code === "string" ? ` [${code}]` : ""}`);
    cur = (cur as { cause?: unknown }).cause;
  }
  return parts.length ? parts.join(" ← ") : String(err);
}

/** 包装底层 fetch:限时、手动跟随并校验重定向、把 HTTP/传输错误映射成 CaldavError。 */
function guardedFetch(base: typeof fetch, timeoutMs: number): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    let url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    for (let hop = 0; hop < MAX_REDIRECTS; hop++) {
      let res: Response;
      try {
        res = await base(url, { ...init, redirect: "manual", signal: AbortSignal.timeout(timeoutMs) });
      } catch (err) {
        throw new CaldavError("network", `CalDAV 请求失败: ${describeCause(err)}`, { cause: err });
      }
      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get("location");
        if (!location) throw new CaldavError("protocol", `HTTP ${res.status} 缺少 Location 头`);
        const next = new URL(location, url);
        if (!isAppleHost(next.hostname)) {
          throw new CaldavError("protocol", `拒绝重定向到非 Apple 域: ${next.host}`);
        }
        url = next.href;
        continue;
      }
      if (res.status === 401 || res.status === 403) {
        throw new CaldavError("auth", `CalDAV 鉴权失败(HTTP ${res.status})`);
      }
      if (res.status === 412) {
        throw new CaldavError("conflict", "CalDAV ETag 冲突(HTTP 412),远端已被修改");
      }
      if (res.status >= 400) {
        throw new CaldavError("protocol", `CalDAV 请求返回 HTTP ${res.status} ${res.statusText}`.trim());
      }
      return res;
    }
    throw new CaldavError("protocol", `CalDAV 重定向超过 ${MAX_REDIRECTS} 次`);
  }) as typeof fetch;
}

const pad2 = (n: number) => String(n).padStart(2, "0");
type IcalTime = InstanceType<typeof ICAL.Time>;

function wallDate(t: IcalTime): string {
  return `${t.year}-${pad2(t.month)}-${pad2(t.day)}`;
}

/** 与 lib/caldav/ical.ts 同一约定:UTC 值换算 +8;floating/TZID 值按墙钟视为上海时间。 */
function shanghaiParts(t: IcalTime): { date: string; time: string } {
  if (t.zone && t.zone.tzid === "UTC") {
    const iso = new Date(t.toJSDate().getTime() + 8 * 3600_000).toISOString();
    return { date: iso.slice(0, 10), time: iso.slice(11, 16) };
  }
  return { date: wallDate(t), time: `${pad2(t.hour)}:${pad2(t.minute)}` };
}

function instantMs(t: IcalTime): number {
  if (t.zone && t.zone.tzid === "UTC") return t.toJSDate().getTime();
  const parts = shanghaiParts(t);
  return fromShanghai(parts.date, t.isDate ? undefined : parts.time).getTime();
}

/** 展开 RRULE 主事件在 [from, to](上海日历日,含两端)内的实例;被 RECURRENCE-ID 覆盖的日期跳过。 */
function expandMaster(master: RemoteItem, ics: string, from: string, to: string, overriddenDates: Set<string>): RemoteItem[] {
  const comp = new ICAL.Component(ICAL.parse(ics));
  let masterComp: InstanceType<typeof ICAL.Component> | null = null;
  for (const v of comp.getAllSubcomponents("vevent")) {
    if (v.hasProperty("rrule") && !v.hasProperty("recurrence-id")) {
      masterComp = v;
      break;
    }
  }
  if (!masterComp) return [master];
  const event = new ICAL.Event(masterComp);
  if (!event.startDate) return [master];
  const rangeStartMs = fromShanghai(from).getTime();
  const rangeEndMs = fromShanghai(to).getTime() + 24 * 3600_000;
  const expansion = new ICAL.RecurExpansion({ component: masterComp, dtstart: event.startDate });
  const out: RemoteItem[] = [];
  let guard = 0;
  let next: IcalTime | null;
  while ((next = expansion.next()) && guard++ < 5000) {
    const occStartMs = instantMs(next);
    if (occStartMs >= rangeEndMs) break;
    const occEnd = next.clone();
    occEnd.addDuration(event.duration);
    if (instantMs(occEnd) < rangeStartMs) continue;
    const start = shanghaiParts(next);
    if (overriddenDates.has(start.date)) continue;
    let endDate: string;
    if (master.allDay) {
      // 全天事件 DTEND 为排他日期,转为含当天在内的最后一天
      const inclusive = occEnd.clone();
      inclusive.adjust(-1, 0, 0, 0);
      endDate = wallDate(inclusive);
    } else {
      endDate = shanghaiParts(occEnd).date;
    }
    out.push({
      ...master,
      href: `${master.href}#${start.date}`,
      recurrenceId: start.date,
      startDate: start.date,
      startTime: master.allDay ? null : start.time,
      endDate,
    });
  }
  return out;
}

/** 单例/覆盖实例是否与 [from, to](上海日历日,含两端)相交。 */
function inRange(item: RemoteItem, from: string, to: string): boolean {
  if (!item.startDate) return true;
  const end = item.endDate ?? item.startDate;
  return item.startDate <= to && end >= from;
}

export async function createCaldavClient(input: {
  username: string;
  appPassword: string;
  fetchImpl?: typeof fetch;
  /** 默认 20000ms;仅测试注入更短值。 */
  timeoutMs?: number;
}): Promise<CaldavClient> {
  const base = input.fetchImpl ?? fetch;
  const fetchGuarded = guardedFetch(base, input.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  let dav: Awaited<ReturnType<typeof createDAVClient>>;
  try {
    dav = await createDAVClient({
      serverUrl: ICLOUD_CALDAV_URL,
      credentials: { username: input.username, password: input.appPassword },
      authMethod: "Basic",
      defaultAccountType: "caldav",
      fetch: fetchGuarded,
    });
  } catch (err) {
    if (err instanceof CaldavError) throw err;
    throw new CaldavError("protocol", `CalDAV 服务发现失败: ${describeCause(err)}`, { cause: err });
  }

  return {
    async listCollections() {
      const calendars = await dav.fetchCalendars();
      // Fail closed when component support is missing; never probe reminder contents.
      return calendars.filter((cal) => cal.components?.includes("VEVENT")).map((cal) => ({
          url: cal.url,
          displayName: typeof cal.displayName === "string" ? cal.displayName : String(cal.displayName ?? ""),
          kind: "event" as const,
          ctag: cal.ctag ?? null,
          syncToken: cal.syncToken ?? null,
        }));
    },

    async fetchEvents(c, from, to) {
      if (c.kind !== "event") throw new CaldavError("protocol", `fetchEvents 只支持事件日历,收到 ${c.kind}: ${c.url}`);
      const objects = await dav.fetchCalendarObjects({
        calendar: { url: c.url },
        timeRange: {
          start: fromShanghai(from).toISOString(),
          end: new Date(fromShanghai(to).getTime() + 24 * 3600_000).toISOString(),
        },
      });
      const out: RemoteItem[] = [];
      for (const obj of objects) {
        const ics = typeof obj.data === "string" ? obj.data : String(obj.data ?? "");
        const items = parseCalendarObject(obj.url, obj.etag ?? "", ics)
          .filter((i) => i.kind === "event")
          // RRULE 主事件不过滤(交由 expandMaster 按区间展开),单例与 RECURRENCE-ID 覆盖按 [from,to] 过滤
          .filter((i) => i.rrule || inRange(i, from, to));
        const overrides = items.filter((i) => i.recurrenceId !== null);
        out.push(...items.filter((i) => i.rrule === false && i.recurrenceId === null));
        out.push(...overrides.map((o) => ({ ...o, href: `${o.href}#${o.recurrenceId}` })));
        const overriddenDates = new Set(overrides.map((o) => o.recurrenceId as string));
        for (const master of items.filter((i) => i.rrule && i.recurrenceId === null)) {
          try {
            out.push(...expandMaster(master, ics, from, to, overriddenDates));
          } catch {
            out.push(master); // 展开失败时至少保留主事件本体
          }
        }
      }
      return out;
    },

    async createObject(c, ics, uid) {
      if (c.kind !== "event") throw new CaldavError("protocol", "Only event calendars support object creation.");
      const filename = `${encodeURIComponent(uid)}.ics`;
      const res = await dav.createCalendarObject({ calendar: { url: c.url }, iCalString: ics, filename });
      return { href: new URL(filename, c.url).href, etag: res.headers.get("etag") ?? "" };
    },

    async getObject(href) {
      const collectionUrl = href.slice(0, href.lastIndexOf("/") + 1);
      const objects = await dav.fetchCalendarObjects({ calendar: { url: collectionUrl }, objectUrls: [href] });
      const obj = objects[0];
      if (!obj || obj.data === undefined) return null;
      return { ics: typeof obj.data === "string" ? obj.data : String(obj.data ?? ""), etag: obj.etag ?? "" };
    },

    async updateObject(href, ics, etag) {
      const res = await dav.updateCalendarObject({ calendarObject: { url: href, data: ics, etag } });
      return res.headers.get("etag") ?? etag;
    },

    async deleteObject(href, etag) {
      await dav.deleteCalendarObject({ calendarObject: { url: href, etag } });
    },
  };
}
