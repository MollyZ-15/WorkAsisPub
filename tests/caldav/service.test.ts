import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createCaldavClient } from "@/lib/caldav/client";
import { openCaldavDb, listMappings, readCaldavState, saveCaldavState, upsertMapping } from "@/lib/caldav/mapping";
import { CaldavService } from "@/lib/caldav/service";
import { getCredential } from "@/lib/settings/credentials";
import { readTaskbook, mutateTaskbook } from "@/lib/taskbook/store";
import type { TaskPlan } from "@/lib/taskbook/types";
import { VaultStore } from "@/lib/vault/store";
import { startFakeCaldav, type FakeCaldavServer, type FakeCalendar } from "./fake-caldav";

const CRLF = "\r\n";
const NOW = new Date("2026-09-11T12:00:00+08:00");
const wrapCal = (...lines: string[]) =>
  ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Test//CN", ...lines, "END:VCALENDAR"].join(CRLF) + CRLF;

function cal(id: string, displayName: string, components: string[], objs: Record<string, string>): FakeCalendar {
  return {
    id,
    displayName,
    components,
    ctag: `"ctag-${id}-1"`,
    syncToken: `"sync-${id}-1"`,
    objects: new Map(
      Object.entries(objs).map(([filename, ics], i) => [filename, { filename, ics, etag: `"etag-${id}-${i}"` }]),
    ),
  };
}

const calendars = (): FakeCalendar[] => [
  cal("cal", "日历", ["VEVENT"], {
    "event.ics": wrapCal("BEGIN:VEVENT", "UID:e-1", "DTSTAMP:20260901T000000Z", "SUMMARY:远端事件", "DTSTART;VALUE=DATE:20260912", "DTEND;VALUE=DATE:20260913", "END:VEVENT"),
  }),
  cal("todos", "提醒", ["VTODO"], {
    "todo-1.ics": wrapCal(
      "BEGIN:VTODO",
      "UID:t-1",
      "DTSTAMP:20260901T000000Z",
      "SUMMARY:远端提醒",
      "DUE;VALUE=DATE:20260912",
      "STATUS:NEEDS-ACTION",
      "END:VTODO",
    ),
  }),
];

let dir: string;
let dbPath: string;
let vaultRoot: string;
let server: FakeCaldavServer;
let service: CaldavService;
let store: VaultStore;
let savedDbEnv: string | undefined;

beforeEach(async () => {
  dir = mkdtempSync(path.join(tmpdir(), "caldav-service-"));
  dbPath = path.join(dir, "app.db");
  vaultRoot = path.join(dir, "vault");
  store = new VaultStore(vaultRoot);
  savedDbEnv = process.env.DATABASE_PATH;
  process.env.DATABASE_PATH = path.join(dir, "stats.db");
  server = await startFakeCaldav({ calendars: calendars() });
  service = new CaldavService(
    dbPath,
    vaultRoot,
    (input) => createCaldavClient({ ...input, fetchImpl: server.fetchImpl }),
    () => NOW,
  );
});

afterEach(async () => {
  if (savedDbEnv === undefined) delete process.env.DATABASE_PATH;
  else process.env.DATABASE_PATH = savedDbEnv;
  await server.close();
  rmSync(dir, { recursive: true, force: true });
});

const plans = async () => (await readTaskbook(store)).document.plans;
const eventCollectionUrl = () => service.status().collections!.find((c) => c.kind === "event")!.url;

async function createLocalPlan(extra: Partial<TaskPlan> = {}): Promise<TaskPlan> {
  const plan: TaskPlan = {
    id: `local-${Math.random().toString(36).slice(2, 8)}`,
    goal: null,
    parentId: null,
    title: "本地事项",
    notes: "",
    schedule: { precision: "day", start: "2026-09-12", end: "2026-09-12" },
    state: "todo",
    origin: "quick",
    ...extra,
  };
  const snap = await readTaskbook(store);
  await mutateTaskbook(store, { operationId: `op-${plan.id}`, expectedEtag: snap.etag, command: { kind: "create", plan } }, NOW.toISOString());
  return plan;
}

describe("configure 与凭据", () => {
  it("configure 存凭据,status 任何字段不回显密码", async () => {
    await service.configure({ username: "me@example.com", appPassword: "abcd-efgh-ijkl" });
    const cred = getCredential<{ username: string; appPassword: string }>(dbPath, "calendar");
    expect(cred).toEqual({ username: "me@example.com", appPassword: "abcd-efgh-ijkl" });
    const status = service.status();
    expect(status.configured).toBe(true);
    expect(JSON.stringify(status)).not.toContain("abcd-efgh-ijkl");
    await service.sync();
    expect(server.requests).toEqual([]);
    expect(service.status().paused).toBe(true);
  });

  it("未配置时 status.configured 为 false", () => {
    expect(service.status().configured).toBe(false);
  });
});

describe("diagnose", () => {
  it("只读:列出集合与条数,不产生任何远程写与本地导入", async () => {
    await service.configure({ username: server.username, appPassword: server.password });
    const result = await service.diagnose();
    expect(result.collections).toHaveLength(1);
    const status = service.status();
    expect(status.collections).toHaveLength(1);
    expect(status.failure).toBeNull();
    expect(status.paused).toBe(false);
    expect(server.requests.every((r) => r.method !== "PUT" && r.method !== "DELETE")).toBe(true);
    expect(await plans()).toHaveLength(0);
  });

  it("401 → paused + failure=auth", async () => {
    await service.configure({ username: server.username, appPassword: "wrong" });
    const result = await service.diagnose();
    expect(result.collections).toBeNull();
    const status = service.status();
    expect(status.paused).toBe(true);
    expect(status.failure).toBe("auth");
  });
});

describe("select 与 sync", () => {
  it("legacy reminder selections stay stored but inactive and cannot be selected again", async () => {
    await service.configure({ username: server.username, appPassword: server.password });
    const collection = { url: "https://caldav.icloud.com/123456789/calendars/todos/", displayName: "旧提醒", kind: "todo" as const, ctag: null, syncToken: null };
    saveCaldavState(dbPath, { collections: [collection], selectedCollections: [collection.url] });
    expect(service.status().collections).toEqual([]);
    expect(service.status().selected).toEqual([]);
    expect(readCaldavState(dbPath).selectedCollections).toEqual([collection.url]);
    await service.sync();
    expect(server.requests).toEqual([]);
    await service.select({ urls: [collection.url] });
    expect(service.status().selected).toEqual([]);
    expect(server.requests).toEqual([]);
  });

  it("disconnect preserves inert legacy mapping data without remote access", async () => {
    const db = openCaldavDb(dbPath);
    const mapping = { planId: "old", collectionUrl: "https://x/reminders/", objectHref: "https://x/reminders/old.ics", uid: "old", etag: "e", direction: "pulled" as const, snapshotHash: "h", recurrenceId: null, kind: "todo" as const };
    upsertMapping(db, mapping);
    await service.disconnect();
    expect(listMappings(db)).toEqual([mapping]);
    expect(server.requests).toEqual([]);
    db.close();
  });

  async function configured() {
    await service.configure({ username: server.username, appPassword: server.password });
    await service.diagnose();
  }

  it("首次 select 后自动首导", async () => {
    await configured();
    await service.select({ urls: [eventCollectionUrl()] });
    const all = await plans();
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ title: "远端事件", origin: "apple" });
    expect(service.status().selected).toEqual([eventCollectionUrl()]);
  });

  it("同步失败退避:失败后 nextAttemptAt 在未来,退避窗口内 sync 不再联网", async () => {
    await configured();
    await service.select({ urls: [eventCollectionUrl()] });
    server.hang = true;
    const flaky = new CaldavService(
      dbPath,
      vaultRoot,
      (input) => createCaldavClient({ ...input, fetchImpl: server.fetchImpl, timeoutMs: 300 }),
      () => NOW,
    );
    saveCaldavState(dbPath, { ...readCaldavState(dbPath), nextAttemptAt: undefined, lastSuccessAt: undefined });
    await flaky.sync();
    const failed = flaky.status();
    expect(failed.failure).toBeTruthy();
    expect(Date.parse(failed.nextAttemptAt!)).toBeGreaterThan(NOW.getTime());
    const before = server.requests.length;
    await flaky.sync();
    expect(server.requests.length).toBe(before);
  });

  it("401 同步失败 → 暂停", async () => {
    await configured();
    await service.select({ urls: [eventCollectionUrl()] });
    const bad = new CaldavService(
      dbPath,
      vaultRoot,
      (input) => createCaldavClient({ ...input, appPassword: "wrong", fetchImpl: server.fetchImpl }),
      () => NOW,
    );
    saveCaldavState(dbPath, { ...readCaldavState(dbPath), nextAttemptAt: undefined, lastSuccessAt: undefined });
    await bad.sync();
    expect(bad.status().paused).toBe(true);
    expect(bad.status().failure).toBe("auth");
  });

  it("retries a persisted auth pause after backoff and imports missed events", async () => {
    await configured();
    const selected = [eventCollectionUrl()];
    await service.select({ urls: selected });
    const [first] = await plans();
    server.putObject("cal", "missed.ics", wrapCal(
      "BEGIN:VEVENT", "UID:e-missed", "DTSTAMP:20260901T000000Z", "SUMMARY:暂停期间新增",
      "DTSTART;VALUE=DATE:20260912", "DTEND;VALUE=DATE:20260913", "END:VEVENT",
    ));

    let now = new Date(NOW.getTime() + 30 * 60_000);
    let outcome: "auth" | "network" | "ok" = "auth";
    let rejectedRequests = 0;
    const restartingService = () => new CaldavService(dbPath, vaultRoot, input => createCaldavClient({
      ...input,
      fetchImpl: async (request, init) => {
        if (outcome === "ok") return server.fetchImpl(request, init);
        rejectedRequests++;
        if (outcome === "network") throw new TypeError("fixture offline");
        return new Response(null, { status: 401 });
      },
    }), () => now);

    await restartingService().sync();
    const paused = readCaldavState(dbPath);
    expect(paused).toMatchObject({ paused: true, failure: "auth", failures: 1, selectedCollections: selected });
    expect(paused.nextAttemptAt).toBe(new Date(now.getTime() + 60_000).toISOString());
    const firstRejections = rejectedRequests;
    now = new Date(Date.parse(paused.nextAttemptAt!) - 1);
    await restartingService().sync();
    expect(rejectedRequests).toBe(firstRejections);

    now = new Date(paused.nextAttemptAt!);
    await restartingService().sync();
    const stillPaused = readCaldavState(dbPath);
    expect(stillPaused).toMatchObject({ paused: true, failure: "auth", failures: 2 });
    expect(stillPaused.nextAttemptAt).toBe(new Date(now.getTime() + 120_000).toISOString());

    now = new Date(stillPaused.nextAttemptAt!);
    outcome = "network";
    await restartingService().sync();
    const offline = readCaldavState(dbPath);
    expect(offline).toMatchObject({ paused: true, failure: "network", failures: 3 });
    expect(await plans()).toEqual([first]);

    now = new Date(offline.nextAttemptAt!);
    outcome = "ok";
    const resumed = await restartingService().sync();
    expect(resumed).toMatchObject({ paused: false, failure: null, lastSuccessAt: now.toISOString(), selected });
    expect(resumed.nextAttemptAt).toBe(new Date(now.getTime() + 30 * 60_000).toISOString());
    expect(readCaldavState(dbPath).failures).toBe(0);
    expect(await plans()).toEqual([first, expect.objectContaining({ title: "暂停期间新增", origin: "apple" })]);
    expect(server.requests.every(request => request.method !== "PUT" && request.method !== "DELETE")).toBe(true);
  });

  it("disconnect 保留本地事项、清空 mapping 与状态", async () => {
    await configured();
    await service.select({ urls: [eventCollectionUrl()] });
    expect(await plans()).toHaveLength(1);
    await service.disconnect();
    expect(await plans()).toHaveLength(1);
    expect((await plans())[0].origin).toBe("apple");
    const db = openCaldavDb(dbPath);
    expect(listMappings(db)).toHaveLength(0);
    db.close();
    const status = service.status();
    expect(status.selected).toEqual([]);
    expect(status.collections).toBeNull();
    const requests = server.requests.length;
    await service.sync();
    expect(server.requests).toHaveLength(requests);
  });
});

describe("linkItem / unlinkItem", () => {
  async function ready() {
    await service.configure({ username: server.username, appPassword: server.password });
    await service.diagnose();
    await service.select({ urls: [eventCollectionUrl()] });
  }

  it("link reminder is rejected even for direct legacy service callers", async () => {
    await ready();
    const plan = await createLocalPlan();
    const before = server.requests.length;
    // @ts-expect-error Deliberately exercise an old runtime caller.
    await expect(service.linkItem({ planId: plan.id, target: "reminder" })).rejects.toThrow();
    const obj = server.getObject("todos", `${encodeURIComponent(plan.id)}.ics`);
    expect(obj).toBeUndefined();
    expect(server.requests.length).toBe(before);
    const db = openCaldavDb(dbPath);
    const mapping = listMappings(db).find((m) => m.planId === plan.id);
    db.close();
    expect(mapping).toBeUndefined();
  });

  it("link event 缺 startTime 拒绝;给齐后写入", async () => {
    await ready();
    const plan = await createLocalPlan();
    await expect(service.linkItem({ planId: plan.id, target: "event" })).rejects.toThrow();
    await service.linkItem({ planId: plan.id, target: "event", startTime: "09:30" });
    const obj = server.getObject("cal", `${encodeURIComponent(plan.id)}.ics`);
    expect(obj!.ics).toContain("DTSTART;TZID=Asia/Shanghai:20260912T093000");
  });

  it("重复 link 拒绝;不存在的 plan 拒绝", async () => {
    await ready();
    const plan = await createLocalPlan();
    await service.linkItem({ planId: plan.id, target: "event", startTime: "09:00" });
    await expect(service.linkItem({ planId: plan.id, target: "event", startTime: "09:00" })).rejects.toThrow();
    await expect(service.linkItem({ planId: "ghost", target: "event", startTime: "09:00" })).rejects.toThrow();
  });

  it("unlink 删除远程对象与 mapping,本地保留", async () => {
    await ready();
    const plan = await createLocalPlan();
    await service.linkItem({ planId: plan.id, target: "event", startTime: "09:00" });
    await service.unlinkItem({ planId: plan.id });
    expect(server.getObject("cal", `${encodeURIComponent(plan.id)}.ics`)).toBeUndefined();
    const db = openCaldavDb(dbPath);
    expect(listMappings(db).find((m) => m.planId === plan.id)).toBeUndefined();
    db.close();
    expect(await plans()).toHaveLength(2); // 远端事件 + 本地事项
  });
});
