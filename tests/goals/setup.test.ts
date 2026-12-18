import { beforeEach, afterEach, it, expect, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { VaultStore } from "@/lib/vault/store";
import { upsertGoal, readGoal, updateGoalBody, deleteGoal } from "@/lib/goals/goals";
import { saveGoalSetup } from "@/lib/goals/setup";
import { deleteHabitDef, upsertHabitDef } from "@/lib/habits/definitions";

let root: string;
let store: VaultStore;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "goal-setup-")); store = new VaultStore(root);
  await store.updateText("Personal/quantities.json", () => JSON.stringify({ quantities: [{ id: "q_words001", name: "Words", unit: "words" }] }));
});
afterEach(async () => { await rm(root, { recursive: true, force: true }); });
const input = { year: 2026, title: "Read", status: "active" as const, metric: { source: "quantity:q_words001", target: 10 } };
it.each(["association", "metric", "sources"] as const)("rejects a newly selected deleted habit through %s", async kind => {
  const { id } = await upsertHabitDef(store, { name: "Read" });
  await deleteHabitDef(store, id);
  const selected = kind === "metric" ? { ...input, metric: { source: `habit:${id}`, target: 10 } }
    : kind === "sources" ? { ...input, sources: [`habit:${id}`] } : input;
  await expect(saveGoalSetup(store, { operationId: randomUUID(), input: selected, editing: false,
    ...(kind === "association" ? { habit: { name: id, conflict: "reject" as const } } : {}),
  })).rejects.toThrow(/deleted|unavailable/i);
  expect(await readGoal(store, "Personal/Goals/2026/Read.md")).toBeNull();
});
it("also rejects deleted sources through direct goal writes", async () => {
  const habit = await upsertHabitDef(store, { name: "Read" });
  await deleteHabitDef(store, habit.id);
  await expect(upsertGoal(store, { ...input, metric: { source: `habit:${habit.id}`, target: 10 } })).rejects.toThrow(/deleted|unavailable/i);
  expect(await readGoal(store, "Personal/Goals/2026/Read.md")).toBeNull();
});
it.each(["metric", "sources"] as const)("preserves an existing deleted %s source on unrelated goal edits", async kind => {
  const { id } = await upsertHabitDef(store, { name: "Read" });
  const original = kind === "metric" ? { ...input, metric: { source: `habit:${id}`, target: 10 } }
    : { ...input, sources: [`habit:${id}`] };
  await saveGoalSetup(store, { operationId: randomUUID(), input: original, editing: false });
  await deleteHabitDef(store, id);
  await saveGoalSetup(store, { operationId: randomUUID(), input: { ...original, reward: "Book" }, editing: true,
    habit: { name: id, conflict: "reject" } });
  expect(await readGoal(store, "Personal/Goals/2026/Read.md")).toMatchObject({ ...original, reward: "Book" });
});
it("cannot resurrect a deleted goal when the final setup receipt failed", async () => {
  const setup = { operationId: randomUUID(), input, editing: false };
  const update = store.updateText.bind(store);
  vi.spyOn(store, "updateText").mockImplementation((rel, transform, options) => {
    if (rel.includes("TaskbookSetup")) return update(rel, (raw, exists) => {
      const next = transform(raw, exists);
      if (JSON.parse(next).stage === "complete") throw new Error("receipt disk failure");
      return next;
    }, options);
    return update(rel, transform, options);
  });
  await expect(saveGoalSetup(store, setup)).rejects.toThrow(/receipt disk/);
  vi.restoreAllMocks();
  await deleteGoal(store, 2026, "Read");
  await expect(saveGoalSetup(new VaultStore(root), setup)).rejects.toThrow(/deleted|no longer|tombstone/i);
  expect(await readGoal(store, "Personal/Goals/2026/Read.md")).toBeNull();
});
it("rejects replay when a previously created goal was removed outside the app", async () => {
  const setup = { operationId: randomUUID(), input, editing: false };
  const update = store.updateText.bind(store);
  vi.spyOn(store, "updateText").mockImplementation((rel, transform, options) => {
    if (rel === `Personal/TaskbookSetup/${setup.operationId}.json`) return update(rel, (raw, exists) => {
      const next = transform(raw, exists);
      if (JSON.parse(next).stage === "complete") throw new Error("receipt failure");
      return next;
    }, options);
    return update(rel, transform, options);
  });
  await expect(saveGoalSetup(store, setup)).rejects.toThrow(/receipt failure/);
  vi.restoreAllMocks();
  await store.deleteFile("Personal/Goals/2026/Read.md");
  await expect(saveGoalSetup(new VaultStore(root), setup)).rejects.toThrow(/no longer|deleted|creation/i);
  expect(await readGoal(store, "Personal/Goals/2026/Read.md")).toBeNull();
});

it("associates support via goal sources; habits.json untouched; replay is a no-op", async () => {
  await store.updateText("Personal/habits.json", () => JSON.stringify({ custom: 1, habits: [{ id: "h_readbook", name: "read", freq: { type: "monthly", count: 3 }, unknown: 2 }] }));
  const habitsBefore = await store.readFile("Personal/habits.json");
  const setup = { operationId: randomUUID(), input, editing: false, habit: { name: "h_readbook", conflict: "reject" as const } };
  expect(await saveGoalSetup(store, setup)).toMatchObject({ stage: "complete", habitName: "h_readbook" });
  const goal = await readGoal(store, "Personal/Goals/2026/Read.md");
  expect(goal?.metric).toEqual(input.metric);
  expect(goal?.sources).toEqual(["habit:h_readbook"]);
  // 关联只写目标侧;habits.json 一个字节不动
  const data = JSON.parse(await store.readFile("Personal/habits.json"));
  expect(data).toMatchObject({ custom: 1, habits: [{ name: "read", unknown: 2, freq: { type: "monthly", count: 3 } }] });
  expect(data.habits[0].goal).toBeUndefined();
  expect(await store.readFile("Personal/habits.json")).toBe(habitsBefore);
  // 重放:receipt 已 complete → no-op,目标文件不变
  const before = await store.readFile("Personal/Goals/2026/Read.md");
  await saveGoalSetup(new VaultStore(root), setup);
  expect(await store.readFile("Personal/Goals/2026/Read.md")).toBe(before);
});

it("rejects associating a missing habit before any write", async () => {
  await store.updateText("Personal/habits.json", () => JSON.stringify([{ id: "h_other001", name: "other" }]));
  const setup = { operationId: randomUUID(), input, editing: false, habit: { name: "h_readbook", conflict: "reject" as const } };
  await expect(saveGoalSetup(store, setup)).rejects.toThrow(/no longer exists/i);
  expect(await readGoal(store, "Personal/Goals/2026/Read.md")).toBeNull();
});

it("habit already declared as primary metric or contribution is idempotent", async () => {
  await store.updateText("Personal/habits.json", () => JSON.stringify([{ id: "h_readbook", name: "read" }]));
  // Primary metric already declares this habit ID.
  const primary = { ...input, title: "Read2", metric: { source: "habit:h_readbook", target: 10 } };
  await saveGoalSetup(store, { operationId: randomUUID(), input: primary, editing: false, habit: { name: "h_readbook", conflict: "reject" } });
  expect((await readGoal(store, "Personal/Goals/2026/Read2.md"))?.sources).toBeUndefined();
  // 已在 sources → 不重复追加
  const existing = { ...input, title: "Read3", sources: ["habit:h_readbook"] };
  await saveGoalSetup(store, { operationId: randomUUID(), input: existing, editing: false, habit: { name: "h_readbook", conflict: "reject" } });
  expect((await readGoal(store, "Personal/Goals/2026/Read3.md"))?.sources).toEqual(["habit:h_readbook"]);
});

it("refuses damaged definitions and unavailable inline-create contract", async () => {
  await store.updateText("Personal/habits.json", () => "{bad");
  const setup = { operationId: randomUUID(), input, editing: false, habit: { name: "h_readbook", conflict: "reject" as const } };
  await expect(saveGoalSetup(store, setup)).rejects.toThrow();
  expect(await store.readFile("Personal/habits.json")).toBe("{bad");
  await store.updateText("Personal/habits.json", () => JSON.stringify([{ id: "h_readbook", name: "read" }]));
  await expect(saveGoalSetup(store, { ...setup, habit: { ...setup.habit, create: { name: "read" } } })).rejects.toThrow(/contract/i);
});

it("preserves unsupported source and body on unrelated setup edits; body edits are checked", async () => {
  const original = { ...input, metric: { source: "external:custom", target: 10000 } };
  const rel = await upsertGoal(store, original);
  await store.updateFrontmatter(rel, data => { data.metric = { ...original.metric, account: "keep" }; });
  await updateGoalBody(store, rel, "Motivation\n", "# Read\n\n");
  await saveGoalSetup(store, { operationId: randomUUID(), input: { ...original, reward: "Book" }, editing: true });
  expect(await readGoal(store, rel)).toMatchObject({ metric: original.metric, reward: "Book", body: "Motivation\n" });
  expect(await store.readFile(rel)).toContain("account: keep");
  await expect(updateGoalBody(store, rel, "Lost", "")).rejects.toThrow();
  expect((await readGoal(store, rel))?.body).toBe("Motivation\n");
});

it("goal write failure propagates; single-write flow leaves no partial association", async () => {
  await store.updateText("Personal/habits.json", () => JSON.stringify([{ id: "h_readbook", name: "read" }]));
  const update = store.updateTextAsync.bind(store);
  const spy = vi.spyOn(store, "updateTextAsync").mockImplementation((rel, transform, options) => {
    if (rel === "Personal/Goals/2026/Read.md") return Promise.reject(new Error("Disk full"));
    return update(rel, transform, options);
  });
  const setup = { operationId: randomUUID(), input, editing: false, habit: { name: "h_readbook", conflict: "reject" as const } };
  await expect(saveGoalSetup(store, setup)).rejects.toThrow("Disk full");
  spy.mockRestore();
  // habits.json 从未被触碰,目标未创建
  expect(JSON.parse(await store.readFile("Personal/habits.json"))[0].goal).toBeUndefined();
  expect(await readGoal(store, "Personal/Goals/2026/Read.md")).toBeNull();
  // 重试撞上 creation-intent 护栏(上次已登记创建意图但目标没落盘),需人工介入
  await expect(saveGoalSetup(new VaultStore(root), setup)).rejects.toThrow(/creation/i);
  expect(await readGoal(store, "Personal/Goals/2026/Read.md")).toBeNull();
});

it("ignores obsolete quota metadata when editing the goal period", async () => {
  const { createGoal } = await import("@/lib/goals/goals");
  const rel = await createGoal(store, input);
  await store.updateFrontmatter(rel, d => { d.quota_overrides = { "2026-11": 8 }; });
  await store.updateText("Personal/habits.json", () => JSON.stringify([{ id: "h_readbook", name: "read" }]));
  await saveGoalSetup(store, { operationId: randomUUID(), editing: true, input: { ...input, end: "2026-10-01" }, habit: { name: "h_readbook", conflict: "reject" } });
  expect(await readGoal(store, rel)).toMatchObject({ end: "2026-10-01" });
  expect(await store.readFile(rel)).toContain("quota_overrides");
});
