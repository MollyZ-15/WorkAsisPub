import { expect, it } from "vitest";
import { dailyMap, dailyManualRecords, hasDailyEntry, readDailyFacts, readDailySources, validateDailyFacts } from "@/lib/vault/daily-schema";

it("defaults missing maps and tolerates malformed read values", () => {
  expect(readDailyFacts({})).toEqual({ habits: {}, habit_notes: {}, quantities: {} });
  expect(readDailyFacts({ habits: { yes: true, bad: 1 }, habit_notes: [], quantities: { good: 2, bad: Infinity } }))
    .toEqual({ habits: { yes: true, bad: false }, habit_notes: {}, quantities: { good: 2 } });
});

it("strict writes reject damaged fact maps and source ledgers", () => {
  for (const key of ["habits", "habit_notes", "quantities", "habit_sources", "quantity_manual", "quantity_bbdc"]) {
    expect(() => validateDailyFacts({ [key]: [] })).toThrow();
  }
  expect(() => validateDailyFacts({ habit_sources: { read: { health: 1 } } })).toThrow();
  expect(() => validateDailyFacts({ habits: { read: 1 } })).toThrow();
});

it("mutable maps preserve existing values and reject damaged containers", () => {
  const data = { quantities: { pages: 2 } };
  dailyMap(data, "quantities").pages = 3;
  expect(data.quantities.pages).toBe(3);
  expect(() => dailyMap({ quantities: [] }, "quantities")).toThrow();
});

it("reads source maps tolerantly without inventing active sources", () => {
  expect(readDailySources({ habit_sources: [] }, "read")).toEqual({});
  expect(readDailySources({ habit_sources: { read: { manual: false, health: true, broken: 1 } } }, "read"))
    .toEqual({ manual: false, health: true });
});

it("initializes manual ledgers from existing totals once and preserves explicit extras", () => {
  const data = { quantities: { pages: 4 } };
  const records = dailyManualRecords(data, "pages");
  expect(records).toEqual([{ value: 4, mode: "supplement" }]);
  records.push({ value: 2, mode: "extra" });
  expect(dailyManualRecords(data, "pages")).toBe(records);
  expect(dailyManualRecords({}, "pages")).toEqual([]);
  expect(() => dailyManualRecords({ quantity_manual: { pages: {} } }, "pages")).toThrow(/ledger/);
});

it("detects only own source-ledger entries even when their value is zero", () => {
  expect(hasDailyEntry({ quantity_bbdc: { pages: 0 } }, "quantity_bbdc", "pages")).toBe(true);
  expect(hasDailyEntry({}, "quantity_bbdc", "pages")).toBe(false);
  expect(hasDailyEntry({ quantity_bbdc: [] }, "quantity_bbdc", "pages")).toBe(false);
  expect(hasDailyEntry({ quantity_bbdc: {} }, "quantity_bbdc", "constructor")).toBe(false);
});
