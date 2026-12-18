import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { VaultStore } from "@/lib/vault/store";
import { dailyRel, DailyNotes, recordStreak } from "@/lib/vault/daily";
import { applyFact, retractFact } from "@/lib/vault/intake";
import { rebuildIndex } from "@/lib/stats/habits";
import { openDb } from "@/lib/stats/db";
import { habitsView } from "@/lib/habits/view";
import { habitDetailView } from "@/lib/habits/detail";
import { FactNotFoundError, IndexRefreshError } from "@/lib/vault/records";
import { deleteHabitDef, upsertHabitDef } from "@/lib/habits/definitions";
import { goalProgress } from "@/lib/goals/progress";
import { readGoal } from "@/lib/goals/goals";

let root: string, store: VaultStore, index: string;
const date = "2026-01-10", habit = "h_read0001", quantity = "q_pages001";
beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "u9-index-"));
  store = new VaultStore(root);
  index = path.join(root, "index.db");
  await store.updateText("Personal/habits.json", () => JSON.stringify({ habits: [{ id: habit, name: "Read", quantity }] }));
  await store.updateText("Personal/quantities.json", () => JSON.stringify({ quantities: [{ id: quantity, name: "Pages" }] }));
});
afterEach(async () => { vi.restoreAllMocks(); await rm(root, { recursive: true, force: true }); });
function rows(table: string) {
  const db = openDb(index);
  try { return db.prepare(`SELECT * FROM ${table} ORDER BY 1, 2`).all(); }
  finally { db.close(); }
}

it("keeps the supplied index incremental while milestones snapshot authoritative facts", async () => {
  const db = openDb(index);
  db.exec("INSERT INTO quantities VALUES ('2000-01-01', 'unrelated', 99)");
  db.close();
  await applyFact(store, index, { kind: "quantity", id: quantity, date, mode: "add", value: 3, operationId: "add" });
  expect(rows("quantities")).toEqual([{ date: "2000-01-01", name: "unrelated", value: 99 }, { date, name: quantity, value: 3 }]);
  expect(rows("habit_checks")).toEqual([{ date, habit, done: 1, note: null }]);
  await retractFact(store, index, { kind: "habit", id: habit, date });
  await retractFact(store, index, { kind: "quantity", id: quantity, date, operationId: "clear" });
  expect(rows("habit_checks")).toEqual([{ date, habit, done: 0, note: null }]);
  await deleteHabitDef(store, habit);
  expect(rows("quantities")).toEqual([{ date: "2000-01-01", name: "unrelated", value: 99 }, { date, name: quantity, value: 0 }]);
});

it("retains COUNT and SUM goals across deletion, name reuse, rebuild and correction", async () => {
  await store.updateText("Personal/Goals/2026/count.md", () => `---\nyear: 2026\ntitle: Count\nstatus: active\nmetric: {source: 'habit:${habit}', target: 10}\n---\n`);
  await store.updateText("Personal/Goals/2026/sum.md", () => `---\nyear: 2026\ntitle: Sum\nstatus: active\nmetric: {source: 'quantity:${quantity}', target: 10}\n---\n`);
  const count = (await readGoal(store, "Personal/Goals/2026/count.md"))!;
  const sum = (await readGoal(store, "Personal/Goals/2026/sum.md"))!;
  await applyFact(store, index, { kind: "quantity", id: quantity, date, mode: "add", value: 3, operationId: "initial" });
  await deleteHabitDef(store, habit);
  const replacement = await upsertHabitDef(store, { name: "Read" });
  for (const rebuild of [false, true]) {
    if (rebuild) await rebuildIndex(store, index);
    expect(await goalProgress(store, index, count, date)).toMatchObject({ current: 1 });
    expect(await goalProgress(store, index, sum, date)).toMatchObject({ current: 3 });
    expect(await habitDetailView(store, index, replacement.id, "month", date)).toMatchObject({ history: [] });
    expect(await habitDetailView(store, index, habit, "month", date)).toMatchObject({ deleted: true, history: [{ date, done: true }] });
  }
  await retractFact(store, index, { kind: "habit", id: habit, date });
  await applyFact(store, index, { kind: "quantity", id: quantity, date, mode: "replace", value: 0, operationId: "clear", historicalHabitId: habit });
  expect(await goalProgress(store, index, count, date)).toMatchObject({ current: 0 });
  expect(await goalProgress(store, index, sum, date)).toMatchObject({ current: 0 });
  const before = [rows("habit_checks"), rows("quantities")];
  await rebuildIndex(store, index);
  expect([rows("habit_checks"), rows("quantities")]).toEqual(before);
});

it("serves day status and historical completion metadata without duplicate diary reads", async () => {
  await applyFact(store, index, { kind: "quantity", id: quantity, date, mode: "supplement", value: 3 });
  const read = vi.spyOn(store, "readFile");
  expect(await habitsView(store, index, date)).toMatchObject([{ doneToday: true, quantityTotal: 3, completionSources: [`quantity:${quantity}`] }]);
  expect(read.mock.calls.filter(([rel]) => rel.startsWith("Daily/"))).toHaveLength(0);
  read.mockClear();
  expect(await habitDetailView(store, index, habit, "month", date)).toMatchObject({ completionSourcesByDate: { [date]: [`quantity:${quantity}`] }, completionNotesByDate: { [date]: [`「${quantity}」当日累计 3`] } });
  // Photos still have one marker read; source metadata must not reread the diary.
  expect(read.mock.calls.filter(([rel]) => rel.startsWith("Daily/"))).toHaveLength(1);
});

it("matches rebuild after moves, source retractions, and unknown markdown IDs", async () => {
  await store.createIfMissing(dailyRel(date), "---\nhabits: {h_unknown1: true}\nquantities: {q_unknown1: 99}\n---\nKeep me\n");
  await applyFact(store, index, { kind: "habit", id: habit, date, done: true, source: "health", note: "walk" });
  await retractFact(store, index, { kind: "habit", id: habit, date, source: "health" });
  await applyFact(store, index, { kind: "quantity", id: quantity, date, mode: "supplement", value: 4 });
  const event = { kind: "event" as const, action: "add" as const, id: "e_trip0001", type: "travel", title: "Trip", date, start: date };
  await applyFact(store, index, event);
  await applyFact(store, index, { ...event, action: "update", date: "2026-01-11", start: "2026-01-11", fromDate: date });
  expect(rows("events")).toMatchObject([{ id: event.id, start: "2026-01-11" }]);
  const tables = ["habit_checks", "quantities", "events", "habit_completion"];
  const before = tables.map(rows);
  const raw = await store.readFile(dailyRel(date));
  await rebuildIndex(store, index);
  expect(tables.map(rows)).toEqual(before);
  expect(await store.readFile(dailyRel(date))).toBe(raw);
  expect(rows("habit_checks")).toEqual([{ date, habit, done: 1, note: "walk" }]);
  await retractFact(store, index, { kind: "event", id: event.id, fromDate: "2026-01-11" });
  expect(rows("events")).toEqual([]);
});

it("home record streak does not enumerate unrelated historical diaries", async () => {
  await new DailyNotes(store).appendNote(date, "A note counts without a habit");
  vi.spyOn(store, "listFiles").mockRejectedValue(new Error("full vault scan forbidden"));
  expect(await recordStreak(store, "2026-01-11")).toBe(1);
});

it("rejects an unknown bbdc habit before saving its quantity", async () => {
  await expect(applyFact(store, index, { kind: "quantity", source: "bbdc", id: quantity, habit: "h_unknown1", account: "acc", rows: [{ date, learned: 2, reviewed: 1 }] })).rejects.toBeInstanceOf(FactNotFoundError);
  expect(await store.readTextIfExists(dailyRel(date))).toBeNull();
});

it("rolls back a failed SQLite projection and repairs it on receipt replay", async () => {
  await applyFact(store, index, { kind: "habit", id: habit, date, done: false });
  const db = openDb(index);
  db.exec("CREATE TRIGGER fail_projection BEFORE INSERT ON habit_completion BEGIN SELECT RAISE(FAIL, 'unavailable'); END;");
  db.close();
  const input = { kind: "habit" as const, id: habit, date, done: true, operationId: "retry" };
  await expect(applyFact(store, index, input)).rejects.toBeInstanceOf(IndexRefreshError);
  await deleteHabitDef(store, habit);
  expect(rows("habit_checks")).toEqual([{ date, habit, done: 0, note: null }]);
  const repaired = openDb(index);
  repaired.exec("DROP TRIGGER fail_projection");
  repaired.close();
  expect(await applyFact(store, index, input)).toEqual({ replayed: true });
  expect(rows("habit_checks")).toEqual([{ date, habit, done: 1, note: null }]);
});

it("indexes successful batch rows even when a later diary is damaged", async () => {
  await store.createIfMissing(dailyRel("2026-01-11"), "---\nhabits: []\n---\n");
  await expect(applyFact(store, index, { kind: "quantity", source: "bbdc", id: quantity, habit, account: "acc", rows: [{ date, learned: 2, reviewed: 1 }, { date: "2026-01-11", learned: 5, reviewed: 0 }] })).rejects.toThrow("Invalid habits");
  expect(rows("quantities")).toEqual([{ date, name: quantity, value: 2 }]);
});

it("concurrent stores leave the index equal to saved totals", async () => {
  await Promise.all(Array.from({ length: 8 }, (_, i) => applyFact(new VaultStore(root), index, { kind: "quantity", id: quantity, date, mode: "add", value: 1, operationId: `add-${i}` })));
  expect(rows("quantities")).toEqual([{ date, name: quantity, value: 8 }]);
  const before = rows("quantities");
  await rebuildIndex(store, index);
  expect(rows("quantities")).toEqual(before);
});
