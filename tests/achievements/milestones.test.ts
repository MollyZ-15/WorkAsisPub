import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import dayjs from "dayjs";
import { VaultStore } from "@/lib/vault/store";
import { createGoal, readGoal, upsertGoal, renameGoal, deleteGoal } from "@/lib/goals/goals";
import { readQuantityDefs, upsertQuantityDef } from "@/lib/quantities/definitions";
import { writeQuantityProgress } from "@/lib/goals/quantity-progress";
import { listAchievements } from "@/lib/achievements/achievements";
import { dailyRel } from "@/lib/vault/daily";
import { serializeFrontmatter } from "@/lib/vault/frontmatter";
import { applyFact } from "@/lib/vault/intake";
import { upsertHabitDef } from "@/lib/habits/definitions";
import { createBook, updateBook } from "@/lib/library/library";
import { confirmQuantitySync, previewQuantitySync, updateQuantitySync } from "@/lib/quantities/sync";
import { mutateTaskbook, readTaskbook } from "@/lib/taskbook/store";
import { createEntityId } from "@/lib/identity";
import { confirmCandidate } from "@/lib/achievements/extract";
import { addCandidate, listPending } from "@/lib/achievements/pending";
import { wallView } from "@/lib/achievements/view";
import { openDb } from "@/lib/stats/db";
import { rebuildIndex } from "@/lib/stats/habits";
import { withMilestones } from "@/lib/achievements/milestones";

let dir: string, store: VaultStore;
const today = () => dayjs().format("YYYY-MM-DD");
beforeEach(async () => { dir = await mkdtemp(path.join(tmpdir(), "milestones-")); store = new VaultStore(dir); });
afterEach(async () => { vi.restoreAllMocks(); await rm(dir, { recursive: true, force: true }); });
const awards = async () => (await listAchievements(store)).achievements;
const tiers = async () => (await awards()).map(a => a.milestone?.threshold).sort((a, b) => a! - b!);
const goal = () => createGoal(store, { title: "Savings", year: dayjs().year(), status: "active", metric: { source: "quantity:new", target: 100 }, quantity: { unit: "yuan" } });
const add = (rel: string, value: number, operationId: string) => writeQuantityProgress(store, { goalRel: rel, date: today(), value, mode: "add", operationId });

it("does not backfill from an empty supplied index", async () => {
  const q = await upsertQuantityDef(store, { name: "Pages" });
  await store.updateText(dailyRel(today()), () => serializeFrontmatter({ quantities: { [q.id]: 60 } }, ""));
  await applyFact(store, path.join(dir, "empty.db"), { kind: "quantity", id: q.id, date: today(), mode: "replace", value: 61, operationId: "correct" });
  expect(await awards()).toEqual([]);
});

it("does not backfill habit history omitted from a supplied index", async () => {
  const h = await upsertHabitDef(store, { name: "Read" });
  for (let i = 5; i > 0; i--) await store.updateText(dailyRel(dayjs().subtract(i, "day").format("YYYY-MM-DD")), () => serializeFrontmatter({ habits: { [h.id]: true } }, ""));
  await applyFact(store, path.join(dir, "empty.db"), { kind: "habit", id: h.id, date: today(), done: true });
  expect(await awards()).toEqual([]);
});

it("recovers interrupted settings as exclusions before the next progress mutation", async () => {
  const q = await upsertQuantityDef(store, { name: "Pages" });
  const original = store.updateText.bind(store);
  vi.spyOn(store, "updateText").mockImplementation((file, transform, options) => original(file, (raw, exists) => {
    const next = transform(raw, exists);
    if (file === "Personal/achievement-milestones.json" && !JSON.parse(next).baseline) throw new Error("checkpoint failed");
    return next;
  }, options));
  await expect(withMilestones(store, () => store.updateText(dailyRel(today()), () => serializeFrontmatter({ quantities: { [q.id]: 10 } }, "")), undefined, true)).rejects.toThrow("checkpoint failed");
  vi.restoreAllMocks();
  await applyFact(store, undefined, { kind: "quantity", id: q.id, date: today(), mode: "replace", value: 30, operationId: "progress" });
  expect(await tiers()).toEqual([30]);
});

it("deletion takes the milestone lock before the goal lifecycle lock", async () => {
  const rel = await goal();
  const [q] = await readQuantityDefs(store);
  await store.updateText("Personal/quantities.json", raw => { const doc = JSON.parse(raw); delete doc.quantities[0].goalId; return JSON.stringify(doc); });
  const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  const read = store.readFile.bind(store);
  vi.spyOn(store, "readFile").mockImplementationOnce(async file => { entered.resolve(); await release.promise; return read(file); });
  const deleting = deleteGoal(store, dayjs().year(), "Savings");
  await entered.promise;
  const saving = upsertGoal(new VaultStore(dir), { title: "Other", year: dayjs().year(), status: "active" });
  release.resolve();
  await Promise.all([deleting, saving]);
  expect(await store.readTextIfExists(rel)).toBeNull();
  expect((await readQuantityDefs(store)).find(item => item.id === q.id)?.goalId).toBeTruthy();
});

it("automatically persists crossed percentage tiers once, not linked cumulative tiers", async () => {
  const rel = await goal();
  await add(rel, 80, "first");
  expect(await tiers()).toEqual([25, 50, 75]);
  await add(rel, 80, "first");
  await add(rel, 20, "finish");
  expect(await tiers()).toEqual([25, 50, 75, 100]);
  expect((await awards()).every(a => a.milestone?.kind === "percent")).toBe(true);
});

it("baselines historical progress immediately before first progress mutation", async () => {
  const rel = await goal();
  const [q] = await readQuantityDefs(store);
  await store.updateText(dailyRel(today()), () => serializeFrontmatter({ quantities: { [q.id]: 60 } }, ""));
  await add(rel, 20, "new");
  expect(await tiers()).toEqual([75]);
});

it("rebaselines target edits but retains earned tiers across correction and rename", async () => {
  const rel = await goal();
  await add(rel, 25, "first");
  const previous = (await readGoal(store, rel))!;
  await upsertGoal(store, { ...previous, metric: { source: previous.metric!.source, target: 40 } }, { mustExist: true });
  expect(await tiers()).toEqual([25]);
  await renameGoal(store, previous.year, previous.title, "Renamed");
  await add(rel, 5, "next");
  expect(await tiers()).toEqual([25, 75]);
});

it("counts lifetime quantity totals and does not revoke or repeat corrected awards", async () => {
  const q = await upsertQuantityDef(store, { name: "Pages", unit: "pages" });
  await store.updateText(dailyRel("2025-01-01"), () => serializeFrontmatter({ quantities: { [q.id]: 4 } }, ""));
  const input = { kind: "quantity" as const, id: q.id, date: today(), mode: "replace" as const, value: 6, operationId: "a" };
  await applyFact(store, undefined, input);
  expect(await tiers()).toEqual([5, 10]);
  await applyFact(store, undefined, { ...input, value: 0, operationId: "b" });
  await applyFact(store, undefined, { ...input, operationId: "c" });
  expect(await tiers()).toEqual([5, 10]);
});

it("persists independent streak awards and keeps them after interruption", async () => {
  const h = await upsertHabitDef(store, { name: "Walk" });
  for (let i = 6; i > 0; i--) await store.updateText(dailyRel(dayjs().subtract(i, "day").format("YYYY-MM-DD")), () => serializeFrontmatter({ habits: { [h.id]: true } }, ""));
  await applyFact(store, undefined, { kind: "habit", id: h.id, date: today(), done: true });
  expect((await awards()).map(a => [a.milestone?.kind, a.milestone?.threshold])).toEqual([["streak", 7]]);
  await applyFact(store, undefined, { kind: "habit", id: h.id, date: today(), done: false });
  expect(await tiers()).toEqual([7]);
});

it("awards library goal progress from persisted book changes", async () => {
  await upsertGoal(store, { title: "Read", year: dayjs().year(), status: "active", metric: { source: "library", target: 4 } });
  await createBook(store, { title: "Book" });
  await updateBook(store, "Book", { status: "done" });
  expect(await tiers()).toEqual([25]);
});

it("awards committed quantity sync projections and scheduled refreshes", async () => {
  const rel = await goal();
  const preview = await previewQuantitySync(store, { source: "bbdc", goalRel: rel, start: today(), end: today() }, [{ date: today(), value: 25 }]);
  await confirmQuantitySync(store, preview.token);
  expect(await tiers()).toEqual([25]);
  await updateQuantitySync(store, "bbdc", async () => [{ date: today(), value: 50 }]);
  expect(await tiers()).toEqual([25, 50]);
});

it("retries an award persistence failure without losing or duplicating the award", async () => {
  const rel = await goal();
  const original = store.updateTextAsync.bind(store);
  const spy = vi.spyOn(store, "updateTextAsync").mockImplementation((file, transform, options) => {
    if (file.startsWith("Personal/Achievements/")) return Promise.reject(new Error("disk unavailable"));
    return original(file, transform, options);
  });
  await expect(add(rel, 25, "first")).rejects.toThrow("disk unavailable");
  expect(await awards()).toEqual([]);
  spy.mockRestore();
  await add(rel, 25, "first");
  expect(await tiers()).toEqual([25]);
});

it("does not resurrect historical tiers after correcting below the baseline", async () => {
  const rel = await goal();
  const [q] = await readQuantityDefs(store);
  await store.updateText(dailyRel(today()), () => serializeFrontmatter({ quantities: { [q.id]: 60 } }, ""));
  await applyFact(store, undefined, { kind: "quantity", id: q.id, date: today(), mode: "replace", value: 0, operationId: "clear" });
  await add(rel, 50, "again");
  expect(await awards()).toEqual([]);
});

it("awards manual progress and taskbook completion, not goal settings", async () => {
  const manual = { title: "Manual", year: dayjs().year(), status: "active" as const, metric: { source: "manual" }, progress: 0 };
  await upsertGoal(store, manual);
  await upsertGoal(store, { ...manual, progress: 25 });
  expect(await tiers()).toEqual([25]);
  const rel = await createGoal(store, { title: "Plans", year: dayjs().year(), status: "active", metric: { source: "plans" } });
  const g = (await readGoal(store, rel))!;
  const id = createEntityId("t");
  let snapshot = await readTaskbook(store);
  snapshot = await mutateTaskbook(store, { operationId: "create", expectedEtag: snapshot.etag, command: { kind: "create", plan: { id, title: "Task", notes: "", parentId: null, state: "todo", goal: { rel, id: g.taskbookGoalId! }, schedule: { precision: "none" } } } }, new Date().toISOString());
  await mutateTaskbook(store, { operationId: "complete", expectedEtag: snapshot.etag, command: { kind: "state", id, state: "done" } }, new Date().toISOString());
  expect(await tiers()).toEqual([25, 25, 50, 75, 100]);
});

it("serializes concurrent stores and deduplicates by business identity", async () => {
  const rel = await goal();
  await Promise.all([store, new VaultStore(dir)].map((s, i) => writeQuantityProgress(s, { goalRel: rel, date: today(), mode: "add", value: 25, operationId: `parallel-${i}` })));
  expect(await tiers()).toEqual([25, 50]);
});

it("does not award when a sync projection rolls back", async () => {
  const rel = await goal();
  await store.updateText(dailyRel(today()), () => serializeFrontmatter({}, ""));
  const preview = await previewQuantitySync(store, { source: "bbdc", goalRel: rel, start: today(), end: today() }, [{ date: today(), value: 100 }]);
  const original = store.updateTextAsync.bind(store);
  vi.spyOn(store, "updateTextAsync").mockImplementation((file, transform, options) => file === dailyRel(today()) ? Promise.reject(new Error("projection failed")) : original(file, transform, options));
  await expect(confirmQuantitySync(store, preview.token)).rejects.toThrow("projection failed");
  expect(await awards()).toEqual([]);
});

it("hides retired goal candidates and rejects stale confirmation without duplicating completion", async () => {
  const db = path.join(dir, "app.db");
  const candidate = addCandidate(db, { kind: "goal", title: "Old", date: today(), note: "", source: "", goal: "Savings", fingerprint: "old" })!;
  expect(listPending(db)).toEqual([]);
  await expect(confirmCandidate(store, db, candidate.id)).rejects.toThrow();
  expect(await awards()).toEqual([]);
});

it("the achievement wall retains live statistics alongside persisted milestones", async () => {
  const h = await upsertHabitDef(store, { name: "Walk" });
  for (let i = 2; i >= 0; i--) await applyFact(store, undefined, { kind: "habit", id: h.id, date: dayjs().subtract(i, "day").format("YYYY-MM-DD"), done: true });
  expect(await wallView(store, path.join(dir, ".cache/achievement-index.sqlite"), today())).toEqual([expect.objectContaining({ kind: "derived", cardKind: "streak", value: 3 })]);
});

it("immediately excludes tiers reached by target edits even after editing back", async () => {
  const rel = await goal();
  await add(rel, 20, "start");
  const g = (await readGoal(store, rel))!;
  await upsertGoal(store, { ...g, metric: { ...g.metric!, target: 40 } }, { mustExist: true });
  await upsertGoal(store, g, { mustExist: true });
  await add(rel, 30, "later");
  expect(await awards()).toEqual([]);
});

it("preserves the baseline across a committed fact with failed index projection", async () => {
  const h = await upsertHabitDef(store, { name: "Walk" });
  const index = path.join(dir, "index.db");
  for (let i = 4; i > 0; i--) await store.updateText(dailyRel(dayjs().subtract(i, "day").format("YYYY-MM-DD")), () => serializeFrontmatter({ habits: { [h.id]: true } }, ""));
  await rebuildIndex(store, index);
  let db = openDb(index);
  db.exec("CREATE TRIGGER fail_projection BEFORE INSERT ON habit_checks BEGIN SELECT RAISE(FAIL, 'unavailable'); END");
  db.close();
  const input = { kind: "habit" as const, id: h.id, date: today(), done: true, operationId: "retry" };
  await expect(applyFact(store, index, input)).rejects.toThrow("Index refresh failed");
  db = openDb(index); db.exec("DROP TRIGGER fail_projection"); db.close();
  await rebuildIndex(store, index);
  await applyFact(store, index, input);
  expect(await tiers()).toEqual([5]);
});

it("assigns legacy goals stable identity before baselining without changing task references", async () => {
  const rel = `Personal/Goals/${dayjs().year()}/Legacy.md`;
  await store.updateText(rel, () => serializeFrontmatter({ year: dayjs().year(), status: "active", metric: { source: "library", target: 4 } }, "keep prose"));
  await createBook(store, { title: "One", status: "done" });
  expect(await tiers()).toEqual([25]);
  const raw = await store.readFile(rel);
  expect(raw).toContain("achievement_goal_id: g_");
  expect(raw).not.toContain("taskbook_goal_id");
  expect(raw).toContain("keep prose");
  const id = (await awards())[0].milestone!.entityId;
  await createBook(store, { title: "Two", status: "done" });
  expect((await awards()).every(a => a.milestone!.entityId === id)).toBe(true);
});

it("labels fixed scheduled streaks in completed due dates", async () => {
  const h = await upsertHabitDef(store, { name: "Walk", weekdays: [0, 1, 2, 3, 4, 5, 6] });
  for (let i = 6; i > 0; i--) await store.updateText(dailyRel(dayjs().subtract(i, "day").format("YYYY-MM-DD")), () => serializeFrontmatter({ habits: { [h.id]: true } }, ""));
  await applyFact(store, undefined, { kind: "habit", id: h.id, date: today(), done: true });
  expect((await awards())[0].milestone).toMatchObject({ kind: "streak", threshold: 7, unit: "次" });
});

it("immediately rebaselines habit frequency edits without awarding", async () => {
  const h = await upsertHabitDef(store, { name: "Walk", freq: 1 });
  for (let i = 6; i >= 0; i--) await store.updateText(dailyRel(dayjs().subtract(i, "day").format("YYYY-MM-DD")), () => serializeFrontmatter({ habits: { [h.id]: true } }, ""));
  await upsertHabitDef(store, { id: h.id, name: "Walk", freq: "daily" });
  await upsertHabitDef(store, { id: h.id, name: "Walk", freq: 1 });
  expect(await awards()).toEqual([]);
  const state = JSON.parse(await store.readFile("Personal/achievement-milestones.json"));
  expect(state.excluded).toContain(`streak:${h.id}:7`);
});

it("retains the pre-mutation baseline if saving the award intent fails", async () => {
  const rel = await goal();
  const original = store.updateText.bind(store);
  vi.spyOn(store, "updateText").mockImplementation((file, transform, options) => {
    if (file === "Personal/achievement-milestones.json") return original(file, (raw, exists) => {
      const next = transform(raw, exists);
      if (JSON.parse(next).pending.length) throw new Error("intent unavailable");
      return next;
    }, options);
    return original(file, transform, options);
  });
  await expect(add(rel, 25, "first")).rejects.toThrow("intent unavailable");
  vi.restoreAllMocks();
  await add(rel, 25, "first");
  expect(await tiers()).toEqual([25]);
});

it("reads each daily note once per observation across multiple quantities", async () => {
  const a = await upsertQuantityDef(store, { name: "Pages" });
  const b = await upsertQuantityDef(store, { name: "Words" });
  const file = dailyRel(today());
  await store.updateText(file, () => serializeFrontmatter({ quantities: { [a.id]: 2, [b.id]: 3 } }, ""));
  const read = vi.spyOn(store, "readFile");
  await withMilestones(store, async () => {});
  expect(read.mock.calls.filter(([rel]) => rel === file)).toHaveLength(2);
});
