import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as fs from "node:fs/promises";
import { openCaldavDb, upsertMapping } from "@/lib/caldav/mapping";
vi.mock("node:fs/promises", async importOriginal => ({ ...await importOriginal<typeof import("node:fs/promises")>() }));
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { VaultStore } from "@/lib/vault/store";
import { createGoal, readGoal } from "@/lib/goals/goals";
import {
  readTaskbook,
  mutateTaskbook,
  TaskbookDataError,
  TaskbookConflictError,
} from "@/lib/taskbook/store";
import type { TaskPlan } from "@/lib/taskbook/types";
let dir: string;
let store: VaultStore;
const rel = "Personal/taskbook.json";
const now = "2026-09-10T12:00:00Z";
const plan = (id = "a"): TaskPlan => ({
  id,
  goal: null,
  parentId: null,
  title: "Same",
  notes: "keep",
  schedule: { precision: "none" },
  state: "todo",
});
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "taskbook-"));
  store = new VaultStore(dir);
});
it("persists DDL edits and clears only the reminder when unchecked", async () => {
  const initial = await readTaskbook(store);
  const schedule = { precision: "day" as const, start: "2026-09-10", end: "2026-09-15" };
  let snapshot = await mutateTaskbook(store, { operationId: "ddl-create", expectedEtag: initial.etag, command: { kind: "create", plan: { ...plan(), schedule } } }, now);
  snapshot = await mutateTaskbook(store, { operationId: "ddl-on", expectedEtag: snapshot.etag, command: { kind: "edit", id: "a", patch: { ddl: true } } }, now);
  expect((await readTaskbook(store)).document.plans[0].ddl).toBe(true);
  snapshot = await mutateTaskbook(store, { operationId: "ddl-off", expectedEtag: snapshot.etag, command: { kind: "edit", id: "a", patch: { ddl: false } } }, now);
  expect(snapshot.document.plans[0]).toMatchObject({ ddl: false, schedule, notes: "keep", state: "todo" });
});
it.each([true, "yes"])("rejects DDL without an explicit day or with invalid flag %s", async ddl => {
  const initial = await readTaskbook(store);
  await expect(mutateTaskbook(store, { operationId: "invalid-ddl", expectedEtag: initial.etag, command: { kind: "create", plan: { ...plan(), ddl } as TaskPlan } }, now)).rejects.toThrow(/DDL/);
});
it("recomputes ancestors after removing the last unfinished sibling without deleting the branch", async () => {
  let snapshot = await readTaskbook(store);
  for (const item of [plan("root"), { ...plan("parent"), parentId: "root" }, { ...plan("done"), parentId: "parent", state: "done" as const }, { ...plan("todo"), parentId: "parent" }]) {
    snapshot = await mutateTaskbook(store, { operationId: `create-${item.id}`, expectedEtag: snapshot.etag, command: { kind: "create", plan: item } }, now);
  }
  snapshot = await mutateTaskbook(store, { operationId: "remove", expectedEtag: snapshot.etag, command: { kind: "remove", id: "todo" } }, now);
  expect(snapshot.document.plans.map(p => [p.id, p.state])).toEqual([["root", "done"], ["parent", "done"], ["done", "done"]]);
  await expect(mutateTaskbook(store, { operationId: "remove-parent", expectedEtag: snapshot.etag, command: { kind: "remove", id: "parent" } }, now)).rejects.toThrow("children");
});
afterEach(() => rm(dir, { recursive: true, force: true }));
it.each(["none", "month"] as const)("rejects implicit day scheduling of %s plans but permits explicit editor changes", async precision => {
  const initial = await readTaskbook(store);
  const item = { ...plan(), schedule: precision === "none" ? { precision } : { precision, start: "2026-09", end: "2026-10" } } as TaskPlan;
  const created = await mutateTaskbook(store, { operationId: "create", expectedEtag: initial.etag, command: { kind: "create", plan: item } }, now);
  const schedule = { precision: "day" as const, start: "2026-09-10", end: "2026-09-10" };
  await expect(mutateTaskbook(store, { operationId: "drag", expectedEtag: created.etag, command: { kind: "schedule", changes: [{ id: "a", schedule }] } }, now)).rejects.toThrow(/editor/i);
  expect((await readTaskbook(store)).etag).toBe(created.etag);
  const edited = await mutateTaskbook(store, { operationId: "editor", expectedEtag: created.etag, command: { kind: "edit", id: "a", patch: { schedule } } }, now);
  expect(edited.document.plans[0].schedule).toEqual(schedule);
});
it("reads missing storage without creating it", async () => {
  expect((await readTaskbook(store)).document.plans).toEqual([]);
  expect(await store.readBinary(rel)).toBeNull();
});
it("edits the associated goal, rebinding contributions and supporting unlink", async () => {
  const quantityGoalRel = await createGoal(store, { title: "Manual", year: 2026, status: "active", metric: { source: "quantity:new", target: 10 }, quantity: { unit: "units" } });
  const quantityGoal = (await readGoal(store, quantityGoalRel))!;
  const plainGoalRel = await createGoal(store, { title: "Plain", year: 2026, status: "active", metric: { source: "plans", target: 10 } });
  const plainGoal = (await readGoal(store, plainGoalRel))!;
  let snapshot = await readTaskbook(store);
  snapshot = await mutateTaskbook(store, { operationId: "create", expectedEtag: snapshot.etag, command: { kind: "create", plan: plan() } }, now);
  // 无数量字段时不能直接关联数量型目标（数量必填）。
  await expect(mutateTaskbook(store, { operationId: "link-quantity", expectedEtag: snapshot.etag, command: { kind: "edit", id: "a", patch: { goal: { rel: quantityGoalRel, id: quantityGoal.taskbookGoalId } } } }, now)).rejects.toThrow(/amount/);
  snapshot = await mutateTaskbook(store, { operationId: "link", expectedEtag: snapshot.etag, command: { kind: "edit", id: "a", patch: { goal: { rel: quantityGoalRel, id: quantityGoal.taskbookGoalId }, amount: 2 } } }, now);
  expect(snapshot.document.plans[0].goal).toEqual({ rel: quantityGoalRel, id: quantityGoal.taskbookGoalId });
  expect(snapshot.document.plans[0].contribution).toEqual({ source: (await readGoal(store, quantityGoalRel))!.metric!.source });
  // 携带数量改挂普通目标：贡献被清除，不触发数量校验。
  snapshot = await mutateTaskbook(store, { operationId: "relink", expectedEtag: snapshot.etag, command: { kind: "edit", id: "a", patch: { goal: { rel: plainGoalRel, id: plainGoal.taskbookGoalId } } } }, now);
  expect(snapshot.document.plans[0].goal).toEqual({ rel: plainGoalRel, id: plainGoal.taskbookGoalId });
  expect(snapshot.document.plans[0].contribution).toBeUndefined();
  snapshot = await mutateTaskbook(store, { operationId: "unlink", expectedEtag: snapshot.etag, command: { kind: "edit", id: "a", patch: { goal: null } } }, now);
  expect(snapshot.document.plans[0].goal).toBeNull();
  expect(snapshot.document.plans[0].contribution).toBeUndefined();
});
it("unions persisted mappings with not-yet-mapped imported events during the write", async () => {
  const dbPath = path.join(dir, "mapping.db");
  const db = openCaldavDb(dbPath);
  const mapping = { collectionUrl: "https://example.test/", etag: "e1", direction: "pulled" as const, kind: "event" as const, snapshotHash: "h", recurrenceId: null };
  upsertMapping(db, { ...mapping, planId: "existing-event", uid: "existing", objectHref: "https://example.test/existing.ics" });
  const initial = (await readTaskbook(store)).document;
  await store.updateText(rel, () => JSON.stringify({ ...initial, plans: [
    { ...plan("root"), state: "done", completedAt: now },
    { ...plan("leaf"), parentId: "root", state: "done", completedAt: now },
    { ...plan("existing-event"), parentId: "root", origin: "apple" },
  ] }));
  try {
    const input = { operationId: "import", expectedEtag: (await readTaskbook(store)).etag, command: { kind: "create" as const, plan: { ...plan("imported"), parentId: "root", origin: "apple" as const } } };
    const imported = await mutateTaskbook(store, input, "2026-09-12T12:00:00Z", new Set(["imported"]), dbPath);
    expect(imported.document.plans[0]).toMatchObject({ state: "done", completedAt: now });
    upsertMapping(db, { ...mapping, planId: "imported", uid: "imported", objectHref: "https://example.test/imported.ics" });
    const next = await mutateTaskbook(store, { operationId: "later", expectedEtag: imported.etag, command: { kind: "state", id: "leaf", state: "done" } }, "2026-09-13T12:00:00Z", undefined, dbPath);
    expect(next.document.plans[0]).toMatchObject({ state: "done", completedAt: now });
  } finally { db.close(); }
});
it.each([
  "",
  "{broken",
  JSON.stringify({ version: 2 }),
  JSON.stringify({
    version: 1,
    plans: [plan(), plan()],
    order: { categories: [], goals: {} },
    receipts: {},
  }),
])("fails closed for damaged storage %s", async (raw) => {
  await store.updateText(rel, () => raw);
  await expect(readTaskbook(store)).rejects.toBeInstanceOf(TaskbookDataError);
  await expect(
    mutateTaskbook(
      store,
      {
        operationId: "x",
        expectedEtag: "stale",
        command: { kind: "create", plan: plan() },
      },
      now,
    ),
  ).rejects.toBeInstanceOf(TaskbookDataError);
  expect(await store.readFile(rel)).toBe(raw);
});
it("replays a lost response across stores without reverting a newer action", async () => {
  const initial = await readTaskbook(store);
  const input = {
    operationId: "create",
    expectedEtag: initial.etag,
    command: { kind: "create" as const, plan: plan() },
  };
  const created = await mutateTaskbook(store, input, now);
  const edited = await mutateTaskbook(
    store,
    {
      operationId: "edit",
      expectedEtag: created.etag,
      command: { kind: "edit", id: "a", patch: { title: "New" } },
    },
    now,
  );
  expect(await mutateTaskbook(new VaultStore(dir), input, now)).toEqual(edited);
  await expect(
    mutateTaskbook(
      store,
      { ...input, command: { kind: "create", plan: plan("b") } },
      now,
    ),
  ).rejects.toBeInstanceOf(TaskbookConflictError);
  await expect(
    mutateTaskbook(store, { ...input, operationId: "other" }, now),
  ).rejects.toBeInstanceOf(TaskbookConflictError);
});
it("preserves unknown envelope, item, order and receipt fields", async () => {
  const document = {
    version: 1,
    extra: { keep: true },
    plans: [{ ...plan(), extra: "keep" }],
    order: { categories: [], goals: {}, extra: 42 },
    receipts: { old: { payloadHash: "abc", extra: true } },
  };
  await store.updateText(rel, () => JSON.stringify(document));
  const snapshot = await readTaskbook(store);
  await mutateTaskbook(
    store,
    {
      operationId: "edit",
      expectedEtag: snapshot.etag,
      command: { kind: "edit", id: "a", patch: { notes: "new" } },
    },
    now,
  );
  expect(JSON.parse(await store.readFile(rel))).toMatchObject({
    ...document,
    plans: [{ ...document.plans[0], notes: "new" }],
  });
});
it("serializes independent stores and rejects stale external bytes", async () => {
  const initial = await readTaskbook(store);
  const results = await Promise.allSettled(
    [store, new VaultStore(dir)].map((s, i) =>
      mutateTaskbook(
        s,
        {
          operationId: String(i),
          expectedEtag: initial.etag,
          command: { kind: "create", plan: plan(String(i)) },
        },
        now,
      ),
    ),
  );
  expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  const snapshot = await readTaskbook(store);
  await store.updateText(rel, (text) => text + "\n");
  await expect(
    mutateTaskbook(
      store,
      {
        operationId: "next",
        expectedEtag: snapshot.etag,
        command: { kind: "create", plan: plan("next") },
      },
      now,
    ),
  ).rejects.toBeInstanceOf(TaskbookConflictError);
});

async function command(
  command: import("@/lib/taskbook/types").TaskbookCommand,
  operationId = crypto.randomUUID(),
  time = now,
) {
  return mutateTaskbook(
    store,
    { operationId, expectedEtag: (await readTaskbook(store)).etag, command },
    time,
  );
}
it("derives parent state, rejects ordinary parent checks and explicitly completes valid branches", async () => {
  await command({ kind: "create", plan: plan("parent") });
  await command({
    kind: "create",
    plan: { ...plan("child"), parentId: "parent" },
  });
  await expect(
    command({ kind: "state", id: "parent", state: "done" }),
  ).rejects.toBeInstanceOf(TaskbookConflictError);
  const done = await command({ kind: "completeBranch", id: "parent" });
  expect(done.document.plans.map((p) => p.state)).toEqual([
    "done",
    "done",
  ]);
  expect(done.document.plans[0].completedAt).toBe(now);
  const reopened = await command({ kind: "state", id: "child", state: "todo" });
  expect(reopened.document.plans.map((p) => p.state)).toEqual([
    "todo",
    "todo",
  ]);
  await command({ kind: "state", id: "child", state: "done" });
  expect((await readTaskbook(store)).document.plans[0].state).toBe("done");
});
it("atomically reopens eligible leaves and ancestors, preserving excluded branches and replay receipts", async () => {
  for (const item of [plan("root"), { ...plan("nested"), parentId: "root" }, { ...plan("leaf"), parentId: "nested" }, { ...plan("pool"), inPool: true, state: "done" as const }])
    await command({ kind: "create", plan: item });
  const done = await command({ kind: "completeBranch", id: "root" });
  const input = { operationId: "reopen", expectedEtag: done.etag, command: { kind: "reopenBranch" as const, id: "root" } };
  const before = await store.readFile(rel);
  const rename = vi.spyOn(fs, "rename").mockRejectedValueOnce(new Error("rename denied"));
  try {
    await expect(mutateTaskbook(store, input, now)).rejects.toThrow("rename denied");
  } finally { rename.mockRestore(); }
  expect(await store.readFile(rel)).toBe(before);
  const reopened = await mutateTaskbook(store, input, now);
  expect(reopened.document.plans.map(p => p.state)).toEqual(["todo", "todo", "todo", "done"]);
  expect(reopened.document.plans.slice(0, 3).every(p => p.completedAt === undefined)).toBe(true);
  expect(reopened.document.plans[3]).toEqual(done.document.plans[3]);
  expect(await mutateTaskbook(new VaultStore(dir), input, now)).toEqual(reopened);
  await expect(mutateTaskbook(store, { ...input, operationId: "stale" }, now)).rejects.toBeInstanceOf(TaskbookConflictError);
  await expect(mutateTaskbook(store, { ...input, command: { kind: "completeBranch", id: "root" } }, now)).rejects.toBeInstanceOf(TaskbookConflictError);
  const redone = await command({ kind: "completeBranch", id: "root" });
  expect(await mutateTaskbook(store, input, now)).toEqual(redone);
});
it.each(["completeBranch", "reopenBranch"] as const)("%s leaves pool untouched", async kind => {
  const state = kind === "completeBranch" ? "todo" as const : "done" as const;
  for (const item of [{ ...plan("pool"), inPool: true, state }])
    await command({ kind: "create", plan: item });
  const before = (await readTaskbook(store)).document.plans;
  await command({ kind, id: "pool" });
  expect((await readTaskbook(store)).document.plans).toEqual(before);
});
it.each(["completeBranch", "reopenBranch"] as const)("%s preserves bytes and receipts on temporary-write and backup failure", async kind => {
  await command({ kind: "create", plan: plan("root") });
  await command({ kind: "create", plan: { ...plan("leaf"), parentId: "root" } });
  if (kind === "reopenBranch") await command({ kind: "completeBranch", id: "root" });
  const snapshot = await readTaskbook(store);
  const before = await store.readFile(rel);
  const input = { operationId: "batch", expectedEtag: snapshot.etag, command: { kind, id: "root" } };
  const writeFile = fs.writeFile;
  for (const failure of ["temporary", "backup"]) {
    const spy = vi.spyOn(fs, "writeFile").mockImplementation(async (file, ...args) => {
      if (failure === "temporary" || String(file).includes(".workasis-backups")) throw new Error(`${failure} denied`);
      return writeFile(file, ...args);
    });
    try { await expect(mutateTaskbook(store, input, now)).rejects.toThrow(`${failure} denied`); }
    finally { spy.mockRestore(); }
    expect(await store.readFile(rel)).toBe(before);
  }
  const changed = await mutateTaskbook(store, input, now);
  expect(changed.document.plans.map(p => p.state)).toEqual(kind === "completeBranch" ? ["done", "done"] : ["todo", "todo"]);
  const repeated = await command({ kind, id: "root" }, "repeat", "2026-09-12T12:00:00Z");
  expect(repeated.document.plans).toEqual(changed.document.plans);
  expect(await store.listFiles(".workasis-backups")).not.toHaveLength(0);
});
it.each(["completeBranch", "reopenBranch"] as const)("%s preserves disconnected structures", async kind => {
  const goal = { rel: "Personal/Goals/2026/Removed.md", disconnected: true };
  for (const item of [{ ...plan("disconnected"), goal }, { ...plan("child"), goal, parentId: "disconnected" }])
    await command({ kind: "create", plan: item });
  const before = (await readTaskbook(store)).document.plans;
  await command({ kind, id: "disconnected" });
  expect((await readTaskbook(store)).document.plans).toEqual(before);
  await expect(command({ kind: "remove", id: "disconnected" })).rejects.toThrow("children");
});
it("reschedules and undoes without changing identity or completion history", async () => {
  await command({ kind: "create", plan: plan() });
  const done = await command({ kind: "state", id: "a", state: "done" });
  await command({
    kind: "schedule",
    changes: [
      {
        id: "a",
        schedule: { precision: "month", start: "2026-09", end: "2026-10" },
      },
    ],
  });
  const undo = await command({
    kind: "schedule",
    changes: [{ id: "a", schedule: { precision: "none" } }],
  });
  expect(undo.document.plans).toEqual(done.document.plans);
  expect(
    (
      await command(
        { kind: "state", id: "a", state: "done" },
        undefined,
        "2026-10-01T00:00:00Z",
      )
    ).document.plans,
  ).toEqual(done.document.plans);
});
it.each([
  { precision: "day", start: "2026-02-29", end: "2026-03-01" },
  { precision: "month", start: "2026-13", end: "2026-13" },
  { precision: "day", start: "2026-10-02", end: "2026-10-01" },
])(
  "rejects invalid dates atomically including a multi-ID batch",
  async (schedule) => {
    await command({ kind: "create", plan: plan() });
    await command({ kind: "create", plan: plan("b") });
    const before = await store.readFile(rel);
    await expect(
      command({
        kind: "schedule",
        changes: [
          {
            id: "a",
            schedule: { precision: "month", start: "2026-09", end: "2026-09" },
          },
          { id: "b", schedule },
        ],
      } as import("@/lib/taskbook/types").TaskbookCommand),
    ).rejects.toBeInstanceOf(TaskbookDataError);
    expect(await store.readFile(rel)).toBe(before);
  },
);
it("rejects foreign IDs, reparenting, invalid creation and unknown command fields", async () => {
  await command({ kind: "create", plan: plan() });
  for (const input of [
    { kind: "state", id: "habit:read", state: "done" },
    { kind: "edit", id: "a", patch: { parentId: "other" } },
    { kind: "create", plan: { ...plan("b"), parentId: "absent" } },
    { kind: "create", plan: { ...plan("b"), title: "  " } },
    { kind: "create", plan: plan() },
    { kind: "edit", id: "a", patch: {}, legacy: true },
  ]) {
    const before = await store.readFile(rel);
    await expect(
      command(input as import("@/lib/taskbook/types").TaskbookCommand),
    ).rejects.toBeInstanceOf(TaskbookDataError);
    expect(await store.readFile(rel)).toBe(before);
  }
});
it("saves navigation ordering while retaining unknown nested metadata", async () => {
  await store.updateText(rel, () =>
    JSON.stringify({
      version: 1,
      plans: [],
      receipts: {},
      order: {
        extra: 1,
        categories: ["A"],
        goals: { A: { mode: "priority", rels: [], extra: 2 } },
      },
    }),
  );
  await command({
    kind: "order",
    order: {
      categories: ["A"],
      goals: { A: { mode: "custom", rels: ["goal.md"] } },
    },
  });
  expect(JSON.parse(await store.readFile(rel)).order).toEqual({
    extra: 1,
    categories: ["A"],
    goals: { A: { mode: "custom", rels: ["goal.md"], extra: 2 } },
  });
});
it("accepts real leap days and applies a valid multi-plan schedule batch", async () => {
  await command({
    kind: "create",
    plan: {
      ...plan(),
      schedule: { precision: "day", start: "2028-02-01", end: "2028-02-02" },
    },
  });
  await command({ kind: "create", plan: plan("b") });
  const next = await command({
    kind: "schedule",
    changes: [
      {
        id: "a",
        schedule: { precision: "day", start: "2028-02-29", end: "2028-03-01" },
      },
      {
        id: "b",
        schedule: { precision: "month", start: "2026-09", end: "2026-10" },
      },
    ],
  });
  expect(next.document.plans.map((p) => p.schedule.precision)).toEqual([
    "day",
    "month",
  ]);
  expect(await store.listFiles(".workasis-backups")).toHaveLength(1);
});
it("hashes replay payloads independently of JSON object key order", async () => {
  const expectedEtag = (await readTaskbook(store)).etag;
  const first = await mutateTaskbook(
    store,
    {
      operationId: "same",
      expectedEtag,
      command: { kind: "create", plan: plan() },
    },
    now,
  );
  const replay = await mutateTaskbook(
    store,
    {
      operationId: "same",
      expectedEtag,
      command: { plan: plan(), kind: "create" },
    },
    now,
  );
  expect(replay).toEqual(first);
});
it("sets creation completion time on the server and rejects invalid clocks", async () => {
  const done = await command({
    kind: "create",
    plan: { ...plan(), state: "done" },
  });
  expect(done.document.plans[0].completedAt).toBe(now);
  await expect(
    command(
      { kind: "state", id: "a", state: "todo" },
      undefined,
      "not-an-instant",
    ),
  ).rejects.toBeInstanceOf(TaskbookDataError);
});
it("rejects malformed known document fields without writing", async () => {
  const initial = (await readTaskbook(store)).document;
  for (const document of [
    { ...initial, plans: null },
    { ...initial, receipts: [] },
    { ...initial, receipts: { x: {} } },
    { ...initial, order: { categories: ["A", "A"], goals: {} } },
    { ...initial, plans: [{ ...plan(), notes: null }] },
    {
      ...initial,
      plans: [
        {
          ...plan(),
          schedule: {
            precision: "day",
            start: "2026-04-31",
            end: "2026-05-01",
          },
        },
      ],
    },
    { ...initial, plans: [{ ...plan(), goal: { rel: "../outside.md" } }] },
  ]) {
    const raw = JSON.stringify(document);
    await store.updateText(rel, () => raw);
    await expect(readTaskbook(store)).rejects.toBeInstanceOf(TaskbookDataError);
    expect(await store.readFile(rel)).toBe(raw);
  }
});

describe("pool claim and unclaim", () => {
  const pooled = (id = "p"): TaskPlan => ({
    ...plan(id),
    origin: "quick",
    inPool: true,
  });
  it("claims atomically: schedule, goal and pool flag in one command", async () => {
    await command({ kind: "create", plan: pooled() });
    const goalRel = await createGoal(store, { title: "g", year: 2026, status: "active" });
    const goal = { rel: goalRel, id: (await readGoal(store, goalRel))!.taskbookGoalId };
    const schedule = {
      precision: "day" as const,
      start: "2026-09-11",
      end: "2026-09-11",
    };
    const next = await command({ kind: "claim", id: "p", schedule, goal });
    const claimed = next.document.plans[0];
    expect(claimed.schedule).toEqual(schedule);
    expect(claimed.goal).toEqual(goal);
    expect(claimed.inPool).toBeUndefined();
    expect(claimed.origin).toBe("quick");
    expect(claimed.notes).toBe("keep");
  });
  it("marks claimed plans as fromPool and clears the mark on unclaim", async () => {
    await command({ kind: "create", plan: pooled() });
    const claimed = await command({
      kind: "claim",
      id: "p",
      schedule: { precision: "day", start: "2026-09-11", end: "2026-09-11" },
      goal: null,
    });
    expect(claimed.document.plans[0].fromPool).toBe(true);
    const returned = await command({ kind: "unclaim", id: "p" });
    expect(returned.document.plans[0].fromPool).toBeUndefined();
  });
  it("rejects claiming a plan that is not in the pool", async () => {
    await command({ kind: "create", plan: plan() });
    await expect(
      command({
        kind: "claim",
        id: "a",
        schedule: { precision: "day", start: "2026-09-11", end: "2026-09-11" },
        goal: null,
      }),
    ).rejects.toThrow(/pool/i);
  });
  it("replays an identical claim without double-applying", async () => {
    await command({ kind: "create", plan: pooled() });
    const operationId = crypto.randomUUID();
    const input = {
      kind: "claim" as const,
      id: "p",
      schedule: {
        precision: "day" as const,
        start: "2026-09-11",
        end: "2026-09-11",
      },
      goal: null,
    };
    const first = await command(input, operationId);
    const replay = await command(input, operationId);
    expect(replay.etag).toBe(first.etag);
    expect(replay.document.plans[0].schedule.precision).toBe("day");
  });
  it("unclaims back to the pool, clearing schedule but keeping notes and origin", async () => {
    await command({ kind: "create", plan: pooled() });
    const goalRel = await createGoal(store, { title: "g", year: 2026, status: "active" });
    await command({
      kind: "claim",
      id: "p",
      schedule: { precision: "day", start: "2026-09-11", end: "2026-09-11" },
      goal: { rel: goalRel, id: (await readGoal(store, goalRel))!.taskbookGoalId },
    });
    const next = await command({ kind: "unclaim", id: "p" });
    const item = next.document.plans[0];
    expect(item.inPool).toBe(true);
    expect(item.schedule).toEqual({ precision: "none" });
    expect(item.origin).toBe("quick");
    expect(item.notes).toBe("keep");
  });
  it("rejects unclaim for children and parents", async () => {
    await command({ kind: "create", plan: pooled("top") });
    await command({
      kind: "claim",
      id: "top",
      schedule: { precision: "none" },
      goal: null,
    });
    await command({
      kind: "create",
      plan: { ...plan("child"), parentId: "top" },
    });
    await expect(command({ kind: "unclaim", id: "child" })).rejects.toThrow(
      /top-level/i,
    );
    await expect(command({ kind: "unclaim", id: "top" })).rejects.toThrow(
      /children/i,
    );
  });
  it("rejects pool items with parents or children at validation", async () => {
    await command({ kind: "create", plan: pooled("p1") });
    await expect(
      command({ kind: "create", plan: { ...plan("c"), parentId: "p1" } }),
    ).rejects.toThrow(/children/i);
    await expect(
      command({
        kind: "create",
        plan: { ...pooled("p2"), parentId: "whatever" },
      }),
    ).rejects.toThrow(/top-level/i);
  });
});

describe("reorder command", () => {
  it("reparents a plan under another and keeps content fields untouched", async () => {
    let snapshot = await readTaskbook(store);
    for (const item of [plan("root"), { ...plan("child"), parentId: "root", title: "子" }, plan("loose")]) {
      snapshot = await mutateTaskbook(store, { operationId: `reorder-create-${item.id}`, expectedEtag: snapshot.etag, command: { kind: "create", plan: item } }, now);
    }
    const plans = snapshot.document.plans.map(p =>
      p.id === "loose" ? { ...p, parentId: "root" } : p);
    snapshot = await mutateTaskbook(store, { operationId: "reorder-1", expectedEtag: snapshot.etag, command: { kind: "reorder", plans } }, now);
    const loose = snapshot.document.plans.find(p => p.id === "loose")!;
    expect(loose.parentId).toBe("root");
    expect(loose.title).toBe("Same");
    expect(loose.notes).toBe("keep");
  });

  it("rejects cycles, missing plans and content tampering", async () => {
    let snapshot = await readTaskbook(store);
    for (const item of [plan("a"), { ...plan("b"), parentId: "a" }]) {
      snapshot = await mutateTaskbook(store, { operationId: `cycle-create-${item.id}`, expectedEtag: snapshot.etag, command: { kind: "create", plan: item } }, now);
    }
    const plans = snapshot.document.plans;
    // 环：a 挂到 b 下
    const cyclic = plans.map(p => p.id === "a" ? { ...p, parentId: "b" } : p);
    await expect(mutateTaskbook(store, { operationId: "cycle", expectedEtag: snapshot.etag, command: { kind: "reorder", plans: cyclic } }, now)).rejects.toThrow();
    // 少一条
    await expect(mutateTaskbook(store, { operationId: "short", expectedEtag: snapshot.etag, command: { kind: "reorder", plans: plans.slice(1) } }, now)).rejects.toThrow("every plan");
    // 内容篡改被忽略（只取 parentId）
    const tampered = plans.map(p => p.id === "b" ? { ...p, title: "改标题", notes: "改备注" } : p);
    const after = await mutateTaskbook(store, { operationId: "tamper", expectedEtag: snapshot.etag, command: { kind: "reorder", plans: tampered } }, now);
    expect(after.document.plans.find(p => p.id === "b")).toMatchObject({ title: "Same", notes: "keep" });
  });
});

it("allows local state toggling on imported events while other mutations stay read-only", async () => {
  const initial = (await readTaskbook(store)).document;
  await store.updateText(rel, () => JSON.stringify({
    ...initial,
    plans: [{ ...plan("evt"), importedEvent: true, schedule: { precision: "day" as const, start: "2026-09-10", end: "2026-09-10" } }],
  }));
  let snapshot = await readTaskbook(store);
  snapshot = await mutateTaskbook(store, { operationId: "evt-done", expectedEtag: snapshot.etag, command: { kind: "state", id: "evt", state: "done" } }, now);
  expect(snapshot.document.plans[0]).toMatchObject({ state: "done", completedAt: now });
  snapshot = await mutateTaskbook(store, { operationId: "evt-undo", expectedEtag: snapshot.etag, command: { kind: "state", id: "evt", state: "todo" } }, now);
  expect(snapshot.document.plans[0].state).toBe("todo");
  expect(snapshot.document.plans[0].completedAt).toBeUndefined();
  await expect(mutateTaskbook(store, { operationId: "evt-edit", expectedEtag: snapshot.etag, command: { kind: "edit", id: "evt", patch: { title: "改名" } } }, now)).rejects.toThrow("Imported event is read-only");
  await expect(mutateTaskbook(store, { operationId: "evt-schedule", expectedEtag: snapshot.etag, command: { kind: "schedule", changes: [{ id: "evt", schedule: { precision: "day" as const, start: "2026-09-11", end: "2026-09-11" } }] } }, now)).rejects.toThrow("Imported event is read-only");
  await expect(mutateTaskbook(store, { operationId: "evt-remove", expectedEtag: snapshot.etag, command: { kind: "remove", id: "evt" } }, now)).rejects.toThrow("Imported event is read-only");
});
