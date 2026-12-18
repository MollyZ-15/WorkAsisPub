import { afterEach, beforeEach, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { VaultStore } from "@/lib/vault/store";
import { createGoal, readGoal, upsertGoal, validateNewGoal } from "@/lib/goals/goals";
import { goalDetail } from "@/lib/goals/detail";
import { openDb } from "@/lib/stats/db";
import { dailyRel } from "@/lib/vault/daily";

let root: string;
let store: VaultStore;
beforeEach(async () => { root = await mkdtemp(join(tmpdir(), "no-quotas-")); store = new VaultStore(root); });
afterEach(async () => { await rm(root, { recursive: true, force: true }); });
const input = { year: 2026, title: "Read", status: "active" as const, start: "2026-09-18", end: "2026-11-20", metric: { source: "habit:h_read0001", target: 10 } };

it("ignores obsolete quota metadata on reads and edits without purging it", async () => {
  const rel = await createGoal(store, input);
  await store.updateFrontmatter(rel, data => { data.quota_overrides = { "2026-11": 999 }; data.taskbook_quota_operations = { old: "receipt" }; });
  expect(await readGoal(store, rel)).not.toHaveProperty("quotaOverrides");
  await upsertGoal(store, { ...input, end: "2026-10-20" });
  expect(await store.readFile(rel)).toContain("quota_overrides");
  await store.updateFrontmatter(rel, data => { data.quota_overrides = "invalid obsolete metadata"; });
  expect(await readGoal(store, rel)).toMatchObject({ end: "2026-10-20" });
});

it("returns actual monthly history without allocated targets", async () => {
  const rel = await createGoal(store, input);
  const dbPath = join(root, "index.db");
  const db = openDb(dbPath);
  for (const date of ["2026-09-17", "2026-09-18", "2026-10-01", "2026-11-20"]) db.prepare("INSERT INTO habit_checks(date, habit, done) VALUES (?, 'h_read0001', 1)").run(date);
  db.close();
  const detail = await goalDetail(store, dbPath, (await readGoal(store, rel))!, "2026-10-10");
  expect(detail.monthly).toEqual([{ month: "2026-09", count: 1 }, { month: "2026-10", count: 1 }]);
  expect(detail.progress.current).toBe(2);
  expect(detail.goal.metric?.target).toBe(10);
});

it("preserves overall target precision and range validation", () => {
  for (const target of [-1, 0.0001, Infinity, Number.MAX_SAFE_INTEGER]) expect(() => validateNewGoal({ ...input, metric: { source: "quantity:q_read0001", target } })).toThrow();
  expect(() => validateNewGoal({ ...input, metric: { source: "quantity:q_read0001", target: 0.125 } })).not.toThrow();
});

it("retains quantity monthly actuals and excludes future records", async () => {
  await store.updateText("Personal/quantities.json", () => JSON.stringify({ quantities: [{ id: "q_savings1", name: "Savings", unit: "yuan" }] }));
  const rel = await createGoal(store, { ...input, start: "2026-01-01", end: "2026-12-31", metric: { source: "quantity:q_savings1", target: 48 } });
  for (const [date, value] of [["2026-08-01", 12], ["2026-09-01", 36], ["2026-10-01", 7]] as const) await store.updateText(dailyRel(date), () => `---\nquantities:\n  q_savings1: ${value}\n---\n`);
  const detail = await goalDetail(store, join(root, "index.db"), (await readGoal(store, rel))!, "2026-09-15");
  expect(detail.monthly).toEqual([{ month: "2026-08", count: 12 }, { month: "2026-09", count: 36 }]);
});

it("retains library period boundaries, future finished dates and total-only undated books", async () => {
  const rel = await createGoal(store, { ...input, metric: { source: "library", target: 10 } });
  for (const [name, status, finished] of [
    ["before", "done", "2026-09-17"], ["start", "done", "2026-09-18"],
    ["future", "done", "2026-11-20"], ["after", "done", "2026-11-21"],
    ["undated", "done", ""], ["reading", "reading", "2026-10-01"],
  ]) await store.writeTextUnique(`Personal/Library/${name}.md`, `---\nstatus: ${status}\nfinished: "${finished}"\n---\n`);
  const detail = await goalDetail(store, join(root, "index.db"), (await readGoal(store, rel))!, "2026-10-10");
  expect(detail.progress.current).toBe(3);
  expect(detail.monthly).toEqual([{ month: "2026-09", count: 1 }, { month: "2026-11", count: 1 }]);
});
