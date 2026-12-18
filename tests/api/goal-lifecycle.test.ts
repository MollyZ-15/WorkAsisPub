import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import dayjs from "dayjs";
import { PATCH, DELETE } from "@/app/api/goals/[title]/route";
import { VaultStore } from "@/lib/vault/store";
import { goalRel, readGoal, upsertGoal } from "@/lib/goals/goals";
import { mutateTaskbook, readTaskbook } from "@/lib/taskbook/store";

let dir: string;
let store: VaultStore;
let previousVault: string | undefined;
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "goal-lifecycle-"));
  previousVault = process.env.VAULT_PATH;
  process.env.VAULT_PATH = dir;
  store = new VaultStore(dir);
});
afterEach(async () => {
  if (previousVault === undefined) delete process.env.VAULT_PATH;
  else process.env.VAULT_PATH = previousVault;
  await rm(dir, { recursive: true, force: true });
});

function call(method: "PATCH" | "DELETE", title = "Read", query = "?year=2026", body = '{"status":"archived"}') {
  const request = new Request(`http://test/api/goals/${encodeURIComponent(title)}${query}`, {
    method, ...(method === "PATCH" ? { body } : {}),
  });
  return (method === "PATCH" ? PATCH : DELETE)(request, { params: Promise.resolve({ title }) });
}

describe("goal lifecycle endpoints", () => {
  it("disconnects the selected goal's plans without deleting their hierarchy or completion history", async () => {
    const rel = await upsertGoal(store, { year: 2026, title: "Read", status: "active" });
    let snapshot = await readTaskbook(store);
    for (const id of ["parent", "child"]) {
      snapshot = await mutateTaskbook(store, { operationId: id, expectedEtag: snapshot.etag, command: { kind: "create", plan: { id, title: id, goal: { rel }, parentId: id === "child" ? "parent" : null, state: "done", schedule: { precision: "none" }, notes: "Keep history" } } }, "2026-09-15T00:00:00Z");
    }
    const before = snapshot.document.plans;
    expect((await call("DELETE")).status).toBe(200);
    expect((await readTaskbook(store)).document.plans).toEqual(before.map(plan => ({ ...plan, goal: { rel, disconnected: true } })));
  });
  it("archives, restores, and deletes only the selected year's goal", async () => {
    for (const year of [2025, 2026]) await upsertGoal(store, {
      year, title: "Read", status: "active", metric: { source: "habit:read", target: 12 }, reward: "book",
    });
    const habits = '{"habits":[{"id":"h_read0001","name":"read"}]}';
    await store.updateText("Personal/habits.json", () => habits);
    await store.updateText("Daily/2026/09/2026-09-09.md", () => "history [[Read]]");
    for (const status of ["archived", "active"]) {
      const res = await call("PATCH", "Read", "?year=2026", JSON.stringify({ status }));
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ ok: true });
      expect(await readGoal(store, goalRel(2026, "Read"))).toMatchObject({ status, reward: "book", metric: { source: "habit:read", target: 12 } });
    }
    const res = await call("DELETE");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(await readGoal(store, goalRel(2026, "Read"))).toBeNull();
    expect(await readGoal(store, goalRel(2025, "Read"))).not.toBeNull();
    expect(await store.readFile("Personal/habits.json")).toBe(habits);
    expect(await store.readFile("Daily/2026/09/2026-09-09.md")).toBe("history [[Read]]");
  });

  it("defaults an omitted year to the current year", async () => {
    await upsertGoal(store, { year: dayjs().year(), title: "Read", status: "active" });
    expect((await call("PATCH", "Read", "")).status).toBe(200);
    expect((await call("DELETE", "Read", "")).status).toBe(200);
  });

  it.each(["PATCH", "DELETE"] as const)("%s returns 404 for missing goals and 400 for unsafe identifiers", async (method) => {
    expect((await call(method)).status).toBe(404);
    expect(await store.listDir("Personal/Goals")).toEqual([]);
    for (const title of ["", " ", ".", "..", "a/b", "a\\b", " Read", "Read ", "a\0b"]) {
      expect((await call(method, title)).status).toBe(400);
    }
    for (const query of ["?year=", "?year=abc", "?year=2026.5", "?year=0000", "?year=999", "?year=10000", "?year=2026&year=2025", "?year=2026%20"]) {
      expect((await call(method, "Read", query)).status).toBe(400);
    }
  });

  it("rejects malformed JSON, unsupported statuses and non-status fields without writing", async () => {
    const rel = await upsertGoal(store, { year: 2026, title: "Read", status: "active" });
    const before = await store.readFile(rel);
    for (const body of ["{", "null", "[]", '"archived"', "{}", '{"status":"done"}', '{"status":true}', '{"status":"archived","reward":"oops"}']) {
      expect((await call("PATCH", "Read", "?year=2026", body)).status).toBe(400);
      expect(await store.readFile(rel)).toBe(before);
    }
  });
});
