import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { VaultStore } from "@/lib/vault/store";
import { createGoal, deleteGoal } from "@/lib/goals/goals";
import { readQuantityDefs, upsertQuantityDef } from "@/lib/quantities/definitions";
import { readQuantityProgress, writeQuantityProgress } from "@/lib/goals/quantity-progress";
import { previewQuantitySync, confirmQuantitySync, fallbackQuantitySync, updateQuantitySync, quantitySyncSettings } from "@/lib/quantities/sync";
import { quantityHistory } from "@/lib/quantities/history";
import { upsertHabitDef } from "@/lib/habits/definitions";
import { parseFrontmatter } from "@/lib/vault/frontmatter";
import { dailyRel } from "@/lib/vault/daily";
import { writeDailyFact } from "@/lib/vault/records";
import { readGoal } from "@/lib/goals/goals";

let dir: string, store: VaultStore, goalRel: string, quantity: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "quantity-sync-")); store = new VaultStore(dir);
  goalRel = await createGoal(store, { title: "Words", year: 2026, status: "active", metric: { source: "quantity:new", target: 100 }, quantity: { unit: "个" } });
  quantity = (await readQuantityDefs(store))[0].id;
});
afterEach(async () => { vi.restoreAllMocks(); await rm(dir, { recursive: true, force: true }); });
const add = (value: number, date: string, operationId = date) => writeQuantityProgress(store, { goalRel, date, value, mode: "add", operationId });
const setUnit = (unit: string) => readQuantityDefs(store).then(defs => upsertQuantityDef(store, { ...defs[0], unit }));
const rows = [{ date: "2026-09-02", value: 50, reviewed: 5 }];

it("rejects a changed unit before confirmation", async () => {
  const preview = await previewQuantitySync(store, { source: "bbdc", goalRel }, rows);
  await setUnit("词");
  await expect(confirmQuantitySync(store, preview.token)).rejects.toThrow(/changed|preview/i);
});

it("ownership migration rejects matching paths with a different goal identity without modifying definitions", async () => {
  await confirmQuantitySync(store, (await previewQuantitySync(store, { source: "bbdc", goalRel }, rows)).token);
  await deleteGoal(store, 2026, "Words");
  await createGoal(store, { title: "Words", year: 2026, status: "active", metric: { source: "quantity:new", target: 100 }, quantity: { unit: "个" } });
  await store.updateText(goalRel, raw => raw.replace(/quantity:q_[A-Za-z0-9_-]+/, `quantity:${quantity}`));
  const before = await store.readFile("Personal/quantities.json");
  await expect(quantitySyncSettings(store, "bbdc")).rejects.toThrow(/ownership/i);
  expect(await store.readFile("Personal/quantities.json")).toBe(before);
});

it("never transfers deleted goal source authority to a same-path replacement", async () => {
  await confirmQuantitySync(store, (await previewQuantitySync(store, { source: "bbdc", goalRel }, rows)).token);
  const stale = await previewQuantitySync(store, { source: "bbdc", goalRel }, rows);
  const oldHistory = await quantityHistory(store, quantity);
  await deleteGoal(store, 2026, "Words");
  const load = vi.fn(async () => [{ date: "2026-09-02", value: 999 }]);
  await updateQuantitySync(store, "bbdc", load);
  expect(load).not.toHaveBeenCalled();
  const replacement = await createGoal(store, { title: "Words", year: 2026, status: "active", metric: { source: "quantity:new", target: 100 }, quantity: { unit: "个" } });
  expect(replacement).toBe(goalRel);
  const currentGoal = (await readGoal(store, replacement))!;
  const current = (await readQuantityDefs(store)).find(q => q.goalId === currentGoal.taskbookGoalId)!;
  const settings = await quantitySyncSettings(store, "bbdc");
  expect(settings.binding).toBeNull();
  expect(settings.goals).toEqual([expect.objectContaining({ quantity: current.id })]);
  await expect(confirmQuantitySync(store, stale.token)).rejects.toThrow(/changed|preview/i);
  await updateQuantitySync(store, "bbdc", load);
  expect(load).not.toHaveBeenCalled();
  const preview = await previewQuantitySync(store, { source: "bbdc", goalRel }, [{ date: "2026-09-02", value: 7 }]);
  expect(preview.quantity).toBe(current.id);
  await confirmQuantitySync(store, preview.token);
  await updateQuantitySync(store, "bbdc", async () => [{ date: "2026-09-02", value: 9 }]);
  expect((await readQuantityProgress(store, goalRel)).total).toBe(9);
  expect(await quantityHistory(store, quantity)).toEqual(oldHistory);
  expect((await quantitySyncSettings(store, "bbdc")).binding?.id).toBe(current.id);
});

it("restores totals, habits, effective records and config after the second daily write fails", async () => {
  const h = await upsertHabitDef(store, { name: "Words", quantity });
  const twoDays = [{ date: "2026-09-01", value: 2 }, { date: "2026-09-02", value: 3 }];
  await confirmQuantitySync(store, (await previewQuantitySync(store, { source: "bbdc", goalRel, habit: h.id }, twoDays)).token);
  const before = await Promise.all(twoDays.map(r => store.readFile(dailyRel(r.date))));
  const config = (await readQuantityDefs(store))[0];
  const write = store.updateTextAsync.bind(store);
  vi.spyOn(store, "updateTextAsync").mockImplementation(async (rel, fn, options) => {
    if (rel === dailyRel(twoDays[1].date)) throw new Error("second day disk failure");
    return write(rel, fn, options);
  });
  await expect(updateQuantitySync(store, "bbdc", async () => twoDays.map(r => ({ ...r, value: 0 })))).rejects.toThrow("second day disk failure");
  expect(await Promise.all(twoDays.map(r => store.readFile(dailyRel(r.date))))).toEqual(before);
  expect((await readQuantityDefs(store))[0]).toMatchObject({ mode: config.mode, sync: { ...config.sync, error: "second day disk failure" } });
});

it("retains a durable recovery journal and reports rollback failure, then recovers on the next settings read", async () => {
  const twoDays = [{ date: "2026-09-01", value: 2 }, { date: "2026-09-02", value: 3 }];
  await confirmQuantitySync(store, (await previewQuantitySync(store, { source: "bbdc", goalRel }, twoDays)).token);
  const before = await store.readFile(dailyRel(twoDays[0].date));
  const write = store.updateTextAsync.bind(store), restore = store.updateText.bind(store);
  vi.spyOn(store, "updateTextAsync").mockImplementation(async (rel, fn, options) => {
    if (rel === dailyRel(twoDays[1].date)) throw new Error("write failed");
    return write(rel, fn, options);
  });
  vi.spyOn(store, "updateText").mockImplementation(async (rel, fn, options) => {
    if (rel === dailyRel(twoDays[0].date)) throw new Error("rollback disk failure");
    return restore(rel, fn, options);
  });
  await expect(updateQuantitySync(store, "bbdc", async () => twoDays.map(r => ({ ...r, value: 9 })))).rejects.toThrow(/recovery|rollback/i);
  expect(await store.readFile("Personal/quantity-sync-recovery.json")).not.toBe("null");
  vi.restoreAllMocks();
  await quantitySyncSettings(new VaultStore(dir), "bbdc");
  expect(await store.readFile(dailyRel(twoDays[0].date))).toBe(before);
});

it("fallback from a legacy BBDC ledger keeps totals and accepts every manual path without replaying old authority", async () => {
  const habit = await upsertHabitDef(store, { name: "Words", quantity });
  const date = "2026-09-02";
  await writeDailyFact(store, { date, fact: { kind: "quantity", mode: "bbdc", name: quantity, account: "old", habit: habit.id, row: { date, learned: 10, reviewed: 2 } } });
  await writeDailyFact(store, { date, fact: { kind: "quantity", mode: "extra", name: quantity, value: 5 } });
  await confirmQuantitySync(store, (await previewQuantitySync(store, { source: "bbdc", goalRel, habit: habit.id }, [{ date, value: 10, reviewed: 2 }])).token);
  expect((await readQuantityProgress(store, goalRel)).total).toBe(10);
  await fallbackQuantitySync(store, "bbdc");
  await writeDailyFact(store, { date, fact: { kind: "quantity", mode: "extra", name: quantity, value: 3 } });
  await add(2, date, "fallback-old");
  await writeDailyFact(store, { date, fact: { kind: "quantity", mode: "bbdc", name: quantity, account: "old", habit: habit.id, row: { date, learned: 99, reviewed: 2 } } });
  expect((await readQuantityProgress(store, goalRel)).total).toBe(15);
});

it("defaults to goal start, locks every quantity entry, preserves last success on failure and requires preview to resume", async () => {
  const preview = await previewQuantitySync(store, { source: "bbdc", goalRel }, rows);
  expect(preview.start).toBe("2026-01-01");
  await confirmQuantitySync(store, preview.token);
  for (const mode of ["add", "replace", "supplement", "extra"] as const) await expect(writeDailyFact(store, { date: "2026-09-01", operationId: mode, fact: { kind: "quantity", name: quantity, mode, value: 1 } })).rejects.toThrow(/managed/i);
  const success = (await readQuantityDefs(store))[0].sync?.lastSuccessAt;
  await expect(updateQuantitySync(store, "bbdc", async () => { throw new Error("offline"); })).rejects.toThrow("offline");
  expect((await readQuantityDefs(store))[0].sync).toMatchObject({ lastSuccessAt: success, error: "offline" });
  await fallbackQuantitySync(store, "bbdc");
  await add(3, "2026-09-03", "fallback");
  await updateQuantitySync(store, "bbdc", async () => [{ date: "2026-09-02", value: 90 }]);
  expect((await readQuantityProgress(store, goalRel)).total).toBe(53);
  const resume = await previewQuantitySync(store, { source: "bbdc", goalRel }, [{ date: "2026-09-02", value: 90 }]);
  expect(resume).toMatchObject({ before: 50, after: 90 });
  await confirmQuantitySync(store, resume.token);
  expect((await readQuantityProgress(store, goalRel)).total).toBe(93);
});

it("BBDC requires new words for automatic checks and leaves missing dates untouched", async () => {
  const habit = await upsertHabitDef(store, { name: "Words", quantity });
  await add(4, "2026-09-01");
  const preview = await previewQuantitySync(store, { source: "bbdc", goalRel, habit: habit.id }, [{ date: "2026-09-02", value: 0, reviewed: 12 }]);
  await confirmQuantitySync(store, preview.token);
  expect((await readQuantityProgress(store, goalRel)).total).toBe(4);
  const data = parseFrontmatter(await store.readFile(dailyRel("2026-09-02"))).data;
  expect(data.habits).toMatchObject({ [habit.id]: false });
  await updateQuantitySync(store, "bbdc", async () => [{ date: "2026-09-02", value: 1, reviewed: 0 }]);
  expect(parseFrontmatter(await store.readFile(dailyRel("2026-09-02"))).data.habits).toMatchObject({ [habit.id]: true });
  await updateQuantitySync(store, "bbdc", async () => [{ date: "2026-09-02", value: 0, reviewed: 12 }]);
  expect(parseFrontmatter(await store.readFile(dailyRel("2026-09-02"))).data.habits).toMatchObject({ [habit.id]: false });
  await writeDailyFact(store, { date: "2026-09-02", fact: { kind: "habit", name: habit.id, done: true } });
  await updateQuantitySync(store, "bbdc", async () => [{ date: "2026-09-02", value: 0, reviewed: 12 }]);
  expect(parseFrontmatter(await store.readFile(dailyRel("2026-09-02"))).data.habits).toMatchObject({ [habit.id]: true });
  await writeDailyFact(store, { date: "2026-09-02", fact: { kind: "habit", name: habit.id, done: false } });
  expect(parseFrontmatter(await store.readFile(dailyRel("2026-09-02"))).data.habits).toMatchObject({ [habit.id]: false });
});

it("rejects stale preview and a second target for the same metric", async () => {
  const preview = await previewQuantitySync(store, { source: "bbdc", goalRel }, rows);
  await add(2, "2026-09-01");
  await expect(confirmQuantitySync(store, preview.token)).rejects.toThrow(/changed|preview/i);
  await confirmQuantitySync(store, (await previewQuantitySync(store, { source: "bbdc", goalRel }, rows)).token);
  const other = await createGoal(store, { title: "Other", year: 2026, status: "active", metric: { source: "quantity:new", target: 100 }, quantity: { unit: "个" } });
  await expect(previewQuantitySync(store, { source: "bbdc", goalRel: other }, rows)).rejects.toThrow(/bound|source/i);
});

it("rejects no data, future dates, invalid rows and does not expand the confirmed range", async () => {
  await expect(previewQuantitySync(store, { source: "bbdc", goalRel }, [])).rejects.toThrow(/data/i);
  await expect(previewQuantitySync(store, { source: "bbdc", goalRel }, [{ date: "2099-01-31", value: 2 }])).rejects.toThrow();
  await expect(previewQuantitySync(store, { source: "bbdc", goalRel }, [{ date: "2026-09-02", value: NaN }])).rejects.toThrow();
  await confirmQuantitySync(store, (await previewQuantitySync(store, { source: "bbdc", goalRel, start: "2026-09-01", end: "2026-09-02" }, [{ date: "2026-09-02", value: 2 }])).token);
  await updateQuantitySync(store, "bbdc", async () => [{ date: "2026-09-02", value: 3 }, { date: "2026-09-03", value: 9 }]);
  expect((await readQuantityProgress(store, goalRel)).total).toBe(3);
});

it("rejects a damaged batch before replacing any successful day", async () => {
  const twoDays = [{ date: "2026-09-01", value: 2 }, { date: "2026-09-02", value: 3 }];
  await confirmQuantitySync(store, (await previewQuantitySync(store, { source: "bbdc", goalRel }, twoDays)).token);
  await store.updateText(dailyRel("2026-09-02"), () => "---\nquantity_records: broken\n---\n");
  await expect(updateQuantitySync(store, "bbdc", async () => twoDays.map(r => ({ ...r, value: 99 })))).rejects.toThrow();
  expect(parseFrontmatter(await store.readFile(dailyRel("2026-09-01"))).data.quantities).toMatchObject({ [quantity]: 2 });
});

it("leaves local writes and mode changes free while the source is loading", async () => {
  const preview = await previewQuantitySync(store, { source: "bbdc", goalRel }, rows);
  await confirmQuantitySync(store, preview.token);
  const habit = await upsertHabitDef(store, { name: "Independent habit" });
  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<typeof rows>();
  const load = vi.fn(() => {
    entered.resolve();
    return release.promise;
  });
  const first = updateQuantitySync(store, "bbdc", load);
  const retry = updateQuantitySync(store, "bbdc", load);
  try {
    await entered.promise;
    await writeDailyFact(store, { date: "2026-09-01", fact: { kind: "habit", name: habit.id, done: true } });
    await fallbackQuantitySync(store, "bbdc");
  } finally {
    release.resolve([{ date: "2026-09-02", value: 90, reviewed: 0 }]);
    await Promise.all([first, retry]);
  }
  expect(load).toHaveBeenCalledTimes(1);
  expect((await quantitySyncSettings(store, "bbdc")).binding?.mode).toBe("manual");
  expect((await readQuantityProgress(store, goalRel)).total).toBe(50);
});
