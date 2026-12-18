import { mkdtemp, rm, access } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET, POST } from "@/app/api/caldav/route";
import { PUT, DELETE } from "@/app/api/settings/integrations/[source]/route";
import { readTaskbook } from "@/lib/taskbook/store";
import { VaultStore } from "@/lib/vault/store";
import { startFakeCaldav, type FakeCaldavServer, type FakeCalendar } from "./fake-caldav";

const CRLF = "\r\n";
const wrapCal = (...lines: string[]) =>
  ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Test//CN", ...lines, "END:VCALENDAR"].join(CRLF) + CRLF;
const icsDate = (offsetDays = 0) =>
  new Date(Date.now() + offsetDays * 24 * 3600_000).toISOString().slice(0, 10).replaceAll("-", "");

const calendars = (): FakeCalendar[] => [
  {
    id: "todos",
    displayName: "提醒",
    components: ["VEVENT"],
    ctag: '"ctag-todos-1"',
    syncToken: '"sync-todos-1"',
    objects: new Map([
      [
        "todo-1.ics",
        {
          filename: "todo-1.ics",
          etag: '"etag-todos-0"',
          ics: wrapCal(
            "BEGIN:VEVENT",
            "UID:t-1",
            "DTSTAMP:20260901T000000Z",
            "SUMMARY:远端事件",
            `DTSTART;VALUE=DATE:${icsDate()}`,
            `DTEND;VALUE=DATE:${icsDate(1)}`,
            "END:VEVENT",
          ),
        },
      ],
    ]),
  },
];

let root: string;
let server: FakeCaldavServer;

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "caldav-route-"));
  vi.stubEnv("APP_DB_PATH", path.join(root, "app.db"));
  vi.stubEnv("DATABASE_PATH", path.join(root, "stats.db"));
  vi.stubEnv("VAULT_PATH", path.join(root, "vault"));
  server = await startFakeCaldav({ calendars: calendars() });
  // 全局 fetch 改写 iCloud 域名到假服务器(不能直接用 server.fetchImpl:它内部还要调全局 fetch)
  const realFetch = globalThis.fetch;
  vi.stubGlobal("fetch", (async (input: RequestInfo | URL, init?: RequestInit) => {
    const raw = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (raw.startsWith("https://caldav.icloud.com"))
      return realFetch(server.url + raw.slice("https://caldav.icloud.com".length), init);
    return realFetch(input, init);
  }) as typeof fetch);
});

afterEach(async () => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  await server.close();
  await rm(root, { recursive: true, force: true });
});

const post = (body: unknown, origin: string | null = "http://localhost") =>
  POST(
    new Request("http://localhost/api/caldav", {
      method: "POST",
      headers: origin ? { origin } : {},
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );

const configure = () => post({ action: "configure", username: "user@example.com", appPassword: "app-specific-password" });

describe("GET", () => {
  it("no-store,不建库不联网", async () => {
    const res = await GET();
    expect(res.headers.get("cache-control")).toContain("no-store");
    expect(await res.json()).toMatchObject({ configured: false, selected: [] });
    await expect(access(path.join(root, "app.db"))).rejects.toThrow();
    expect(server.requests).toHaveLength(0);
  });
});

describe("同源与参数校验", () => {
  it("跨站或缺 origin 一律 403", async () => {
    for (const origin of [null, "https://evil.example"]) {
      expect((await post({ action: "configure", username: "a", appPassword: "b" }, origin)).status).toBe(403);
    }
    await expect(access(path.join(root, "app.db"))).rejects.toThrow();
  });

  it("非 JSON 400;未知 action 400", async () => {
    expect((await post("{")).status).toBe(400);
    expect((await post({ action: "explode" })).status).toBe(400);
  });

  it("拒绝旧 reminder 请求且不联网", async () => {
    expect((await post({ action: "linkItem", planId: "x", target: "reminder" })).status).toBe(400);
    expect(server.requests).toHaveLength(0);
  });
});

describe("配置与同步流程", () => {
  it("configure 后凭据不出现在任何响应体", async () => {
    const res = await configure();
    expect(res.status).toBe(200);
    expect(await res.text()).not.toContain("app-specific-password");
    expect(await (await GET()).text()).not.toContain("app-specific-password");
  });

  it("diagnose → select → 首导;响应均 no-store", async () => {
    await configure();
    const diag = await post({ action: "diagnose" });
    expect(diag.status).toBe(200);
    expect(diag.headers.get("cache-control")).toContain("no-store");
    const { collections } = await diag.json();
    expect(collections).toHaveLength(1);

    const sel = await post({ action: "select", urls: [collections[0].url] });
    expect(sel.status).toBe(200);
    const plans = (await readTaskbook(new VaultStore(path.join(root, "vault")))).document.plans;
    expect(plans).toHaveLength(1);
    expect(plans[0]).toMatchObject({ title: "远端事件", origin: "apple" });
  });

  it("sync 失败返回 502 且不泄露细节", async () => {
    await post({ action: "configure", username: "user@example.com", appPassword: "wrong-password" });
    await post({ action: "diagnose" });
    const res = await post({ action: "sync" });
    expect(res.status).toBe(502);
    expect(await res.text()).not.toContain("wrong-password");
  });

  it("linkItem 参数缺失 400", async () => {
    await configure();
    expect((await post({ action: "linkItem" })).status).toBe(400);
    expect((await post({ action: "linkItem", planId: "x", target: "bogus" })).status).toBe(400);
    expect((await post({ action: "unlinkItem" })).status).toBe(400);
  });
});

describe("凭据收口", () => {
  const ctx = { params: Promise.resolve({ source: "calendar" }) };
  it("PUT /api/settings/integrations/calendar 返回 409 指向专用弹窗", async () => {
    const res = await PUT(
      new Request("http://localhost/api/settings/integrations/calendar", {
        method: "PUT",
        body: JSON.stringify({ username: "a", appPassword: "b" }),
      }),
      ctx,
    );
    expect(res.status).toBe(409);
    expect(res.headers.get("cache-control")).toContain("no-store");
    expect(await res.json()).toEqual({ error: "请使用苹果日历专用配置弹窗。" });
  });
  it("DELETE /api/settings/integrations/calendar 返回 409", async () => {
    const res = await DELETE(new Request("http://localhost/api/settings/integrations/calendar", { method: "DELETE" }), ctx);
    expect(res.status).toBe(409);
    expect(res.headers.get("cache-control")).toContain("no-store");
    expect(await res.json()).toEqual({ error: "请使用苹果日历专用配置弹窗断开连接。" });
  });
});
