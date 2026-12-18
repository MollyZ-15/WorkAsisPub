import { mkdtemp, rm } from "node:fs/promises";
import Database from "better-sqlite3";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({ authenticated: true }));
vi.mock("@/auth", () => ({
  auth: async () => (session.authenticated ? { user: { id: "owner" } } : null),
}));

import { GET, POST } from "@/app/api/taskbook/route";
import { createCaldavClient } from "@/lib/caldav/client";
import { getMapping, openCaldavDb, readCaldavState, saveCaldavState, upsertMapping } from "@/lib/caldav/mapping";
import { caldavPushNow } from "@/lib/caldav/push";
import { CaldavService } from "@/lib/caldav/service";
import { setCredential } from "@/lib/settings/credentials";
import { mutateTaskbook, readTaskbook } from "@/lib/taskbook/store";
import type { TaskPlan } from "@/lib/taskbook/types";
import { VaultStore } from "@/lib/vault/store";
import { startFakeCaldav, type FakeCaldavServer } from "./fake-caldav";

const NOW_ISO = "2026-09-11T12:00:00.000Z";
const TODO_COLLECTION = {
  url: "https://caldav.icloud.com/123456789/calendars/reminders/",
  displayName: "提醒",
  kind: "todo" as const,
  ctag: null,
  syncToken: null,
};

let root: string;
let dbPath: string;
let vault: string;
let server: FakeCaldavServer;
let store: VaultStore;

beforeEach(async () => {
  session.authenticated = true;
  root = await mkdtemp(path.join(tmpdir(), "caldav-taskbook-ui-"));
  dbPath = path.join(root, "app.db");
  vault = path.join(root, "vault");
  store = new VaultStore(vault);
  vi.stubEnv("APP_DB_PATH", dbPath);
  vi.stubEnv("DATABASE_PATH", path.join(root, "stats.db"));
  vi.stubEnv("VAULT_PATH", vault);
  server = await startFakeCaldav();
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

const plan = (id: string): TaskPlan => ({
  id,
  goal: null,
  parentId: null,
  title: `事项 ${id}`,
  notes: "",
  schedule: { precision: "day", start: "2026-09-12", end: "2026-09-12" },
  state: "todo",
  origin: "quick",
});

async function createPlan(p: TaskPlan) {
  const snap = await readTaskbook(store);
  return mutateTaskbook(store, { operationId: `create-${p.id}`, expectedEtag: snap.etag, command: { kind: "create", plan: p } }, NOW_ISO);
}

/** Calendar-only connection; legacy fixture can explicitly retain a reminder selection. */
async function linkedService(legacy = false) {
  setCredential(dbPath, "calendar", { username: server.username, appPassword: server.password });
  const collection = legacy ? TODO_COLLECTION : { ...TODO_COLLECTION, url: TODO_COLLECTION.url.replace("reminders", "work"), kind: "event" as const };
  saveCaldavState(dbPath, { collections: [collection], selectedCollections: [collection.url] });
  return new CaldavService(dbPath, vault, (input) => createCaldavClient(input), () => new Date(NOW_ISO));
}

async function eventually(check: () => boolean, ms = 3000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < ms) {
    if (check()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error("eventually 超时");
}

describe("GET /api/taskbook 附带 appleSynced", () => {
  it("projects authoritative event starts without changing snapshots or mappings", async () => {
    const service = await linkedService();
    // Exercise recurrence and its override without importing 180 days of unrelated instances.
    const standup = server.getObject("work", "standup.ics")!;
    server.putObject("work", "standup.ics", standup.ics.replace("RRULE:FREQ=DAILY", "RRULE:FREQ=DAILY;COUNT=3"));
    await service.sync();
    const before = await readTaskbook(store);
    const db = openCaldavDb(dbPath);
    const mappings = db.prepare("SELECT * FROM caldav_items").all();
    const state = db.prepare("SELECT * FROM caldav_connection").all();
    const requests = server.requests.length;
    const body = await (await GET(new Request("http://localhost/api/taskbook"))).json();
    const byTitle = (title: string) => before.document.plans.find(p => p.title === title)!;
    expect(body.eventTimes[byTitle("每日站会(改期)").id]).toBe("14:00");
    expect(Object.values(body.eventTimes)).toContain("09:30");
    expect(body.document).toEqual(before.document);
    expect(body.etag).toBe(before.etag);
    expect(await readTaskbook(store)).toEqual(before);
    expect(db.prepare("SELECT * FROM caldav_items").all()).toEqual(mappings);
    expect(db.prepare("SELECT * FROM caldav_connection").all()).toEqual(state);
    expect(server.requests.slice(requests).every(r => !["PUT", "DELETE"].includes(r.method))).toBe(true);
    expect(server.requests.length).toBe(requests);
    db.close();
  });

  it("distinguishes all-day, midnight, UTC local time, missing and replaced objects", async () => {
    const service = await linkedService();
    server.calendar("work")!.objects.clear();
    const event = (uid: string, start: string) => [
      "BEGIN:VCALENDAR", "VERSION:2.0", "BEGIN:VEVENT", `UID:${uid}`,
      start, `SUMMARY:${uid}`, "END:VEVENT", "END:VCALENDAR",
    ].join("\r\n");
    server.putObject("work", "utc.ics", event("utc", "DTSTART:20260912T013000Z"));
    server.putObject("work", "midnight.ics", event("midnight", "DTSTART;TZID=Asia/Shanghai:20260912T000000"));
    server.putObject("work", "all-day.ics", event("all-day", "DTSTART;VALUE=DATE:20260912"));
    await service.sync();
    const before = await readTaskbook(store);
    const id = (title: string) => before.document.plans.find(p => p.title === title)!.id;
    expect((await (await GET(new Request("http://localhost/api/taskbook"))).json()).eventTimes).toEqual({ [id("utc")]: "09:30", [id("midnight")]: "00:00" });
    server.putObject("work", "utc.ics", event("replacement", "DTSTART:20260912T033000Z"));
    server.calendar("work")!.objects.delete("midnight.ics");
    saveCaldavState(dbPath, { ...readCaldavState(dbPath), nextAttemptAt: undefined });
    await service.sync();
    expect((await (await GET(new Request("http://localhost/api/taskbook"))).json()).eventTimes).toEqual({});
  });

  it("serves cached times without any network even when the calendar is unavailable", async () => {
    const service = await linkedService();
    await createPlan(plan("a"));
    await service.linkItem({ planId: "a", target: "event", startTime: "09:00" });
    server.redirectRootTo = "https://example.com/";
    server.hang = true;
    const requests = server.requests.length;
    const response = await GET(new Request("http://localhost/api/taskbook"));
    expect(response.status).toBe(200);
    expect((await response.json()).eventTimes).toEqual({ a: "09:00" });
    expect(server.requests.length).toBe(requests);
  });

  it("omits stale dates, disabled calendars and switched accounts locally", async () => {
    const service = await linkedService();
    server.calendar("work")!.objects.clear();
    const created = await createPlan(plan("a"));
    await service.linkItem({ planId: "a", target: "event", startTime: "09:00" });
    await mutateTaskbook(store, { operationId: "move", expectedEtag: created.etag, command: { kind: "edit", id: "a", patch: { schedule: { precision: "day", start: "2026-09-13", end: "2026-09-13" } } } }, NOW_ISO);
    expect((await (await GET(new Request("http://localhost/api/taskbook"))).json()).eventTimes).toEqual({});
    await caldavPushNow(["a"]);
    expect((await (await GET(new Request("http://localhost/api/taskbook"))).json()).eventTimes).toEqual({ a: "09:00" });
    const state = readCaldavState(dbPath);
    saveCaldavState(dbPath, { ...state, selectedCollections: [] });
    expect((await (await GET(new Request("http://localhost/api/taskbook"))).json()).eventTimes).toEqual({});
    saveCaldavState(dbPath, state);
    expect((await (await GET(new Request("http://localhost/api/taskbook"))).json()).eventTimes).toEqual({});
    await service.sync();
    expect((await (await GET(new Request("http://localhost/api/taskbook"))).json()).eventTimes.a).toBe("09:00");
    setCredential(dbPath, "calendar", { username: "other-account", appPassword: server.password });
    const requests = server.requests.length;
    expect((await (await GET(new Request("http://localhost/api/taskbook"))).json()).eventTimes).toEqual({});
    expect(server.requests.length).toBe(requests);
  });

  it("omits pre-cache mappings until sync backfills them without changing IDs", async () => {
    const service = await linkedService();
    server.calendar("work")!.objects.clear();
    await createPlan(plan("a"));
    await service.linkItem({ planId: "a", target: "event", startTime: "09:00" });
    const db = new Database(dbPath);
    db.exec("DROP TABLE caldav_event_times");
    const mapping = getMapping(db, "a");
    const requests = server.requests.length;
    expect((await (await GET(new Request("http://localhost/api/taskbook"))).json()).eventTimes).toEqual({});
    expect(server.requests.length).toBe(requests);
    expect(db.prepare("SELECT 1 FROM sqlite_master WHERE name='caldav_event_times'").get()).toBeUndefined();
    await service.sync();
    expect((await (await GET(new Request("http://localhost/api/taskbook"))).json()).eventTimes.a).toBe("09:00");
    expect(getMapping(db, "a")).toEqual(mapping);
    db.close();
  });

  it("refreshes changed starts, clears all-day conversions and removes unlinked cache rows", async () => {
    const service = await linkedService();
    server.calendar("work")!.objects.clear();
    await createPlan(plan("a"));
    await service.linkItem({ planId: "a", target: "event", startTime: "09:00" });
    const original = server.getObject("work", "a.ics")!.ics;
    server.putObject("work", "a.ics", original.replace("T090000", "T093000"));
    await service.sync();
    expect((await (await GET(new Request("http://localhost/api/taskbook"))).json()).eventTimes).toEqual({ a: "09:30" });
    server.putObject("work", "a.ics", original.replace("DTSTART;TZID=Asia/Shanghai:20260912T090000", "DTSTART;VALUE=DATE:20260912"));
    saveCaldavState(dbPath, { ...readCaldavState(dbPath), nextAttemptAt: undefined });
    await service.sync();
    expect((await (await GET(new Request("http://localhost/api/taskbook"))).json()).eventTimes).toEqual({});
    await service.unlinkItem({ planId: "a" });
    const db = openCaldavDb(dbPath);
    expect(db.prepare("SELECT * FROM caldav_event_times").all()).toEqual([]);
    db.close();
  });

  it("无连接时为空数组;有 mapping 时返回对应 planId", async () => {
    const empty = await (await GET(new Request("http://localhost/api/taskbook"))).json();
    expect(empty.appleSynced).toEqual([]);
    expect(empty.eventTimes).toEqual({});

    const db = openCaldavDb(dbPath);
    upsertMapping(db, {
      planId: "p1",
      collectionUrl: TODO_COLLECTION.url,
      objectHref: `${TODO_COLLECTION.url}p1.ics`,
      uid: "p1",
      etag: '"e1"',
      direction: "pushed",
      snapshotHash: "h",
      recurrenceId: null,
    });
    db.close();
    const body = await (await GET(new Request("http://localhost/api/taskbook"))).json();
    expect(body.appleSynced).toEqual([]);
  });

  it("appleEvents 只含拉取自事件集合的 planId;无连接时为空数组", async () => {
    const empty = await (await GET(new Request("http://localhost/api/taskbook"))).json();
    expect(empty.appleEvents).toEqual([]);

    const db = openCaldavDb(dbPath);
    const base = {
      collectionUrl: TODO_COLLECTION.url,
      etag: '"e1"',
      snapshotHash: "h",
      recurrenceId: null,
    };
    upsertMapping(db, { ...base, planId: "evt", objectHref: "https://x/evt.ics", uid: "evt", direction: "pulled", kind: "event" });
    upsertMapping(db, { ...base, planId: "todo", objectHref: "https://x/todo.ics", uid: "todo", direction: "pulled", kind: "todo" });
    upsertMapping(db, { ...base, planId: "pushed", objectHref: "https://x/p.ics", uid: "p", direction: "pushed", kind: "event" });
    db.close();
    const body = await (await GET(new Request("http://localhost/api/taskbook"))).json();
    expect(body.appleEvents).toEqual(["evt"]);
  });
});

describe("caldavPushNow", () => {
  it.each(["todo", undefined] as const)("legacy %s mapping stays inert on edit, completion and unlink", async (kind) => {
    const service = await linkedService(true);
    await createPlan(plan("legacy"));
    const remote = server.getObject("reminders", "buy-milk.ics")!;
    const db = openCaldavDb(dbPath);
    const mapping = {
      planId: "legacy", collectionUrl: TODO_COLLECTION.url,
      objectHref: `${TODO_COLLECTION.url}buy-milk.ics`, uid: "buy-milk-1",
      etag: remote.etag, direction: "pushed" as const, snapshotHash: "old",
      recurrenceId: null, kind,
    };
    upsertMapping(db, mapping);
    const before = server.requests.length;
    await caldavPushNow(["legacy"]);
    const snap = await readTaskbook(store);
    await mutateTaskbook(store, { operationId: "complete", expectedEtag: snap.etag, command: { kind: "state", id: "legacy", state: "done" } }, NOW_ISO);
    await caldavPushNow(["legacy"]);
    await service.unlinkItem({ planId: "legacy" });
    expect(server.requests.length).toBe(before);
    expect(server.getObject("reminders", "buy-milk.ics")).toEqual(remote);
    expect(getMapping(db, "legacy")).toEqual(mapping);
    expect((await readTaskbook(store)).document.plans.find((p) => p.id === "legacy")?.state).toBe("done");
    db.close();
  });

  it("本地变更即时推到苹果", async () => {
    const service = await linkedService();
    await createPlan(plan("a"));
    await service.linkItem({ planId: "a", target: "event", startTime: "09:00" });

    const snap = await readTaskbook(store);
    await mutateTaskbook(store, { operationId: "edit-a", expectedEtag: snap.etag, command: { kind: "edit", id: "a", patch: { title: "改后标题" } } }, NOW_ISO);

    await caldavPushNow(["a"]);
    expect(server.getObject("work", "a.ics")!.ics).toContain("SUMMARY:改后标题");
  });

  it("无 mapping 的 id 直接返回,不联网", async () => {
    await linkedService();
    const before = server.requests.length;
    await caldavPushNow(["ghost"]);
    expect(server.requests.length).toBe(before);
  });
});

describe("POST /api/taskbook 触发即时推送", () => {
  it("edit 后远程标题被更新", async () => {
    const service = await linkedService();
    const created = await createPlan(plan("a"));
    await service.linkItem({ planId: "a", target: "event", startTime: "09:00" });

    const res = await POST(
      new Request("http://test/api/taskbook", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          operationId: "edit-via-route",
          expectedEtag: created.etag,
          command: { kind: "edit", id: "a", patch: { title: "路由改动" } },
        }),
      }),
    );
    expect(res.status).toBe(200);
    await eventually(() => (server.getObject("work", "a.ics")?.ics ?? "").includes("SUMMARY:路由改动"));
  });
});
