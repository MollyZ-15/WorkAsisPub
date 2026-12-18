import { afterEach, beforeEach, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { VaultStore } from "@/lib/vault/store";
import { writeDailyFact } from "@/lib/vault/records";
import { goalDetail } from "@/lib/goals/detail";
import { parseGoal } from "@/lib/goals/goals";
import { listEvents } from "@/lib/stats/events";
import { rebuildIndex } from "@/lib/stats/habits";

let root: string, store: VaultStore, db: string;
const rel = "Personal/Goals/2026/travel.md";
beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "scoped-events-"));
  store = new VaultStore(root); db = path.join(root, "index.db");
  await store.createIfMissing(rel, "---\ntaskbook_goal_id: g_12345678\nmetric: {source: 'event:travel', target: 4}\n---\n");
});
afterEach(() => rm(root, { recursive: true, force: true }));

it("counts an owned multiday event once for its stable owner, never a same-type goal, alongside legacy events", async () => {
  const goal = parseGoal(rel, await store.readFile(rel));
  await writeDailyFact(store, { date: "2026-08-30", fact: { kind: "event", action: "add", id: "owned", type: "travel", title: "Trip", start: "2026-08-30", end: "2026-09-03", goalId: "g_12345678" } }, db);
  await writeDailyFact(store, { date: "2026-09-01", fact: { kind: "event", action: "add", id: "legacy", type: "travel", title: "Old", start: "2026-09-01" } }, db);
  for (const policy of [undefined, "v1"] as const) {
    const detail = await goalDetail(store, db, { ...goal, taskbookPolicy: policy }, "2026-09-15");
    expect(detail.progress.current).toBe(2);
    expect(detail.monthly.filter(m => m.count).map(m => [m.month, m.count])).toEqual([["2026-08", 1], ["2026-09", 1]]);
    const other = await goalDetail(store, db, { ...goal, rel: "Personal/Goals/2026/other.md", taskbookGoalId: "g_87654321", taskbookPolicy: policy }, "2026-09-15");
    expect(other.progress.current).toBe(1);
    expect(other.contributions.flatMap(b => b.items).map(i => i.text)).toEqual(["Old"]);
  }
  const quantity = await goalDetail(store, db, { ...goal, metric: { source: "quantity:q_test1234", target: 10 } }, "2026-09-15");
  expect(quantity.progress.current).toBe(0);
  expect(quantity.contributions.flatMap(b => b.items).some(i => i.text.includes("Trip"))).toBe(true);
  const direction = await goalDetail(store, db, { ...goal, mode: "direction", metric: undefined }, "2026-09-15");
  expect(direction.contributions.flatMap(b => b.items).some(i => i.text.includes("Trip"))).toBe(true);
  await rebuildIndex(store, db);
  expect(listEvents(db, "2026-09-01", "2026-09-02").find(e => e.id === "owned")).toMatchObject({ goalId: "g_12345678", days: 2 });
});

it("rejects nonexistent owners and reversed ranges before writing", async () => {
  const fact = { kind: "event" as const, action: "add" as const, id: "bad", type: "travel", title: "Trip", start: "2026-09-01" };
  await expect(writeDailyFact(store, { date: fact.start, fact: { ...fact, goalId: "g_missing1" } }, db)).rejects.toThrow(/goal|目标/i);
  await expect(writeDailyFact(store, { date: fact.start, fact: { ...fact, end: "2026-08-31" } }, db)).rejects.toThrow(/end|结束/i);
});

it("rejects ambiguous goal ownership from a goal path", async () => {
  await store.createIfMissing("Personal/Goals/2026/duplicate.md", await store.readFile(rel));
  await expect(writeDailyFact(store, { date: "2026-09-01", fact: { kind: "event", action: "add", id: "ambiguous", type: "travel", title: "Trip", start: "2026-09-01", goalRel: rel } }, db)).rejects.toThrow(/goal|目标/i);
});
