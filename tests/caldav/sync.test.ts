import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createCaldavClient, type CaldavClient } from "@/lib/caldav/client";
import { patchEventFields } from "@/lib/caldav/ical";
import { openCaldavDb, listMappings, getMapping, upsertMapping, type State } from "@/lib/caldav/mapping";
import { reconcile } from "@/lib/caldav/sync";
import { readTaskbook, mutateTaskbook } from "@/lib/taskbook/store";
import { VaultStore } from "@/lib/vault/store";
import { startFakeCaldav, type FakeCaldavServer } from "./fake-caldav";

const NOW = new Date("2026-09-11T12:00:00+08:00");
let dir: string;
let dbPath: string;
let server: FakeCaldavServer;
let client: CaldavClient;
let store: VaultStore;
let state: State;
const root = () => path.join(dir, "vault");
const run = () => reconcile({ db: dbPath, vaultRoot: root(), client, state, now: NOW });
const plans = async () => (await readTaskbook(store)).document.plans;

beforeEach(async () => {
  dir = mkdtempSync(path.join(tmpdir(), "caldav-sync-"));
  dbPath = path.join(dir, "app.db");
  store = new VaultStore(root());
  vi.stubEnv("DATABASE_PATH", path.join(dir, "stats.db"));
  server = await startFakeCaldav();
  // Keep recurrence/exception coverage without importing 185 daily occurrences.
  // Each import runs real milestone observations and two SQLite index rebuilds.
  const standup = server.getObject("work", "standup.ics")!;
  server.putObject("work", "standup.ics", standup.ics.replace("RRULE:FREQ=DAILY", "RRULE:FREQ=DAILY;COUNT=5"));
  client = await createCaldavClient({ username: server.username, appPassword: server.password, fetchImpl: server.fetchImpl });
  state = { collections: await client.listCollections(), selectedCollections: ["https://caldav.icloud.com/123456789/calendars/work/", "https://caldav.icloud.com/123456789/calendars/reminders/"] };
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await server.close();
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});
async function local(command: Parameters<typeof mutateTaskbook>[1]["command"], sourceWrite = false) {
  const snap = await readTaskbook(store);
  return mutateTaskbook(store, { operationId: crypto.randomUUID(), expectedEtag: snap.etag, command }, NOW.toISOString(), new Set(), dbPath, sourceWrite);
}
async function eventPlan() {
  const db = openCaldavDb(dbPath);
  const mapping = listMappings(db).find((m) => m.uid === "dentist-1")!;
  db.close();
  return (await plans()).find((p) => p.id === mapping.planId)!;
}

describe("calendar reconciliation", () => {
  it("preserves completed ancestors during imports and remote removal using the reconcile database", async () => {
    // Deliberately differs from the process default: reconcile owns an explicit DB.
    vi.stubEnv("APP_DB_PATH", path.join(dir, "unrelated.db"));
    await run();
    const event = await eventPlan();
    const completedAt = "2026-09-01T12:00:00Z";
    await store.updateText("Personal/taskbook.json", text => {
      const document = JSON.parse(text);
      document.plans.find((p: { id: string }) => p.id === event.id).parentId = "parent";
      const base = { goal: null, notes: "", schedule: { precision: "none" }, state: "done", completedAt };
      document.plans.push({ ...base, id: "parent", parentId: null, title: "Parent" }, { ...base, id: "leaf", parentId: "parent", title: "Leaf" });
      return JSON.stringify(document);
    });
    const ics = server.getObject("work", "dentist.ics")!.ics.replace("dentist-1", "new-event");
    server.putObject("work", "new.ics", ics);
    expect((await run()).pulled).toBe(1);
    expect((await plans()).find(p => p.id === "parent")).toMatchObject({ state: "done", completedAt });
    const db = openCaldavDb(dbPath);
    const imported = listMappings(db).find(m => m.uid === "new-event")!;
    db.close();
    expect(imported).toMatchObject({ kind: "event", direction: "pulled" });
    server.calendar("work")!.objects.delete("new.ics");
    expect((await run()).deleted).toBe(1);
    expect((await plans()).find(p => p.id === imported.planId)).toBeUndefined();
    expect((await plans()).find(p => p.id === "parent")).toMatchObject({ state: "done", completedAt });
  });
  it("imports only events, records kinds, expands recurring instances, and is idempotent", async () => {
    await run();
    expect((await plans()).some((p) => p.title === "买牛奶")).toBe(false);
    const db = openCaldavDb(dbPath);
    const mappings = listMappings(db);
    expect(mappings.length).toBeGreaterThan(1);
    expect(mappings.every((m) => m.kind === "event" && m.direction === "pulled")).toBe(true);
    expect(mappings.some((m) => m.recurrenceId && m.objectHref.includes("#"))).toBe(true);
    db.prepare("UPDATE caldav_items SET kind = NULL").run();
    db.close();
    expect(await run()).toEqual({ pulled: 0, pushed: 0, conflicts: 0, deleted: 0 });
    const after = openCaldavDb(dbPath);
    expect(listMappings(after).every((m) => m.kind === "event")).toBe(true);
    after.close();
  });

  it("pushes trusted source event edits, pulls remote edits, and resolves conflicts remotely", async () => {
    await run();
    const p = await eventPlan();
    await expect(local({ kind: "edit", id: p.id, patch: { title: "local" } })).rejects.toThrow(/read-only/);
    await local({ kind: "edit", id: p.id, patch: { title: "local" } }, true);
    expect((await run()).pushed).toBe(1);
    expect(server.getObject("work", "dentist.ics")!.ics).toContain("SUMMARY:local");
    await local({ kind: "edit", id: p.id, patch: { title: "conflict" } }, true);
    server.putObject("work", "dentist.ics", patchEventFields(server.getObject("work", "dentist.ics")!.ics, { title: "remote" }));
    expect((await run()).conflicts).toBe(1);
    expect((await plans()).find((x) => x.id === p.id)?.title).toBe("remote");
  });

   it("allows local completion on imported events without pushing or conflicting remotely", async () => {
    await run();
    const p = await eventPlan();
    await local({ kind: "state", id: p.id, state: "done" });
    expect((await plans()).find((x) => x.id === p.id)?.state).toBe("done");
    // 事件完成状态仅本地:吸收进 snapshotHash,不推远程、不构成冲突
    expect(await run()).toEqual({ pulled: 0, pushed: 0, conflicts: 0, deleted: 0 });
    expect(server.getObject("work", "dentist.ics")).toBeDefined();
    expect((await plans()).find((x) => x.id === p.id)?.state).toBe("done");
    await expect(local({ kind: "remove", id: p.id })).rejects.toThrow(/read-only/);
    expect((await run()).deleted).toBe(0);
    expect(server.getObject("work", "dentist.ics")).toBeDefined();
  });

  it("remote event deletion removes the mapped local event", async () => {
    await run();
    const p = await eventPlan();
    server.calendar("work")!.objects.delete("dentist.ics");
    expect((await run()).deleted).toBe(1);
    expect((await plans()).find((x) => x.id === p.id)).toBeUndefined();
  });

  it("retries an event write after an ETag conflict", async () => {
    await run();
    let attempts = 0;
    client = await createCaldavClient({ username: server.username, appPassword: server.password, fetchImpl: async (input, init) => {
      if (init?.method === "PUT" && attempts++ === 0) return new Response(null, { status: 412 });
      return server.fetchImpl(input, init);
    } });
    await local({ kind: "edit", id: (await eventPlan()).id, patch: { title: "retry" } }, true);
    expect((await run()).pushed).toBe(1);
    expect(attempts).toBe(2);
    expect(server.getObject("work", "dentist.ics")!.ics).toContain("SUMMARY:retry");
  });
});

describe("retired reminders", () => {
  it.each(["todo", undefined] as const)("preserves %s mappings and local tasks even in a mixed event collection", async (kind) => {
    const ics = server.getObject("reminders", "buy-milk.ics")!.ics;
    server.putObject("work", "legacy.ics", ics);
    await local({ kind: "create", plan: { id: "legacy", goal: null, parentId: null, title: "retained", notes: "notes", schedule: { precision: "none" }, state: "todo", origin: "apple" } });
    const db = openCaldavDb(dbPath);
    const mapping = { planId: "legacy", collectionUrl: state.selectedCollections![0], objectHref: `${state.selectedCollections![0]}legacy.ics`, uid: "buy-milk-1", etag: server.getObject("work", "legacy.ics")!.etag, direction: "pushed" as const, snapshotHash: "old", recurrenceId: null, kind };
    upsertMapping(db, mapping);
    await run();
    expect((await plans()).find((p) => p.id === "legacy")?.title).toBe("retained");
    await local({ kind: "state", id: "legacy", state: "done" });
    await run();
    await local({ kind: "remove", id: "legacy" });
    await run();
    expect(getMapping(db, "legacy")).toEqual(mapping);
    expect(server.getObject("work", "legacy.ics")!.ics).toBe(ics);
    expect(server.requests.filter((r) => r.method === "PUT" || r.method === "DELETE")).toEqual([]);
    db.close();
  });
});
