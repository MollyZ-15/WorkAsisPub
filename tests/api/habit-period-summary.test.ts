import { afterEach, beforeEach, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { VaultStore } from "@/lib/vault/store";
import { dailyRel } from "@/lib/vault/daily";
import { rebuildIndex } from "@/lib/stats/habits";
import { GET } from "@/app/api/habits/summary/route";

let dir: string;
let store: VaultStore;
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "habit-period-"));
  process.env.VAULT_PATH = dir;
  process.env.DATABASE_PATH = path.join(dir, "index.db");
  store = new VaultStore(dir);
});
afterEach(async () => {
  delete process.env.VAULT_PATH;
  delete process.env.DATABASE_PATH;
  await rm(dir, { recursive: true, force: true });
});
const get = (query = "from=2026-09-28&to=2026-10-04") => GET(new Request(`http://test/api/habits/summary?${query}`));

it.each([
  ["2026-09-14", "2026-09-20", [7, 3, 2, 3, 0], [false, false, true, false, false]],
  ["2026-09-01", "2026-09-30", [30, 13, 8, 13, 2], [false, true, false, false, false]],
  ["2028-02-01", "2028-02-29", [29, 13, 8, 12, 2], [false, true, false, false, false]],
  ["2027-02-01", "2027-02-28", [28, 12, 8, 12, 2], [false, true, false, false, false]],
] as const)("uses current schedules for the full range %s to %s", async (from, to, targets, approximate) => {
  await store.updateText("Personal/habits.json", () => JSON.stringify({ habits: [
    { id: "h_daily001", name: "Daily", freq: "daily" },
    { id: "h_weekly01", name: "Weekly", freq: 3 },
    { id: "h_month001", name: "Monthly", freq: { type: "monthly", count: 8 } },
    { id: "h_fixed001", name: "Fixed weekdays", weekdays: [0, 2, 4] },
    { id: "h_dates001", name: "Fixed dates", monthdays: [1, 30, 31] },
  ] }));
  const data = await (await get(`from=${from}&to=${to}`)).json();
  expect(data.habits.map((h: { target: number }) => h.target)).toEqual(targets);
  expect(data.habits.map((h: { targetApproximate: boolean }) => h.targetApproximate)).toEqual(approximate);
  expect(data.habits.map((h: { count: number }) => h.count)).toEqual([0, 0, 0, 0, 0]);
});

it("counts inclusive cross-month history once per day and keeps each quantity and unit separate", async () => {
  await store.updateText("Personal/habits.json", () => JSON.stringify({ habits: [
    { id: "h_read0001", name: "Reading", quantity: "q_pages001" },
    { id: "h_run00001", name: "Running", quantity: "q_km000001" },
    { id: "h_empty001", name: "Empty" },
    { id: "h_shared01", name: "Shared", quantity: "q_pages001" },
    { id: "h_unknown1", name: "Unknown", quantity: "q_missing1" },
  ] }));
  await store.updateText("Personal/quantities.json", () => JSON.stringify({ quantities: [
    { id: "q_pages001", name: "Pages", unit: "页" }, { id: "q_km000001", name: "Distance", unit: "km" },
  ] }));
  for (const [date, value, done] of [
    ["2026-09-27", 100, true], ["2026-09-28", 0.1, true],
    ["2026-09-30", 0.2, false], ["2026-10-04", 2, true], ["2026-10-05", 100, true],
  ] as const) {
    await store.updateFrontmatter(dailyRel(date), data => {
      data.habits = { h_read0001: done, h_run00001: done };
      data.habit_sources = { h_read0001: { manual: done, health: done } };
      data.quantities = { q_pages001: value, q_km000001: value * 10 };
    });
  }
  await rebuildIndex(store, process.env.DATABASE_PATH!);
  const response = await get();
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ from: "2026-09-28", to: "2026-10-04", habits: [
    { id: "h_read0001", name: "Reading", count: 2, archived: false, deleted: false, quantity: { id: "q_pages001", name: "Pages", unit: "页", total: 2.3 } },
    { id: "h_run00001", name: "Running", count: 2, archived: false, deleted: false, quantity: { id: "q_km000001", name: "Distance", unit: "km", total: 23 } },
    { id: "h_empty001", name: "Empty", count: 0, archived: false, deleted: false },
    { id: "h_shared01", name: "Shared", count: 0, archived: false, deleted: false, quantity: { id: "q_pages001", name: "Pages", unit: "页", total: 2.3 } },
    { id: "h_unknown1", name: "Unknown", count: 0, archived: false, deleted: false, quantity: { id: "q_missing1", name: "q_missing1", unit: null, total: 0 } },
  ].map(habit => ({ ...habit, target: 7, targetApproximate: false })) });
});

it("retains archived/deleted history including false and zero records, without showing unrelated retired habits", async () => {
  await store.updateText("Personal/habits.json", () => JSON.stringify({ habits: [
    { id: "h_archived", name: "Archived", archived: true },
    { id: "h_deleted1", name: "Deleted", deleted: true, quantity: "q_zero0001" },
    { id: "h_absent01", name: "Absent", archived: true },
  ] }));
  await store.updateText("Personal/quantities.json", () => JSON.stringify({ quantities: [{ id: "q_zero0001", name: "Zero" }] }));
  await store.updateFrontmatter(dailyRel("2026-10-04"), data => {
    data.habits = { h_archived: false };
    data.quantities = { q_zero0001: 0 };
  });
  await rebuildIndex(store, process.env.DATABASE_PATH!);
  expect((await (await get()).json()).habits).toEqual([
    { id: "h_archived", name: "Archived", count: 0, archived: true, deleted: false },
    { id: "h_deleted1", name: "Deleted", count: 0, archived: false, deleted: true, quantity: { id: "q_zero0001", name: "Zero", unit: null, total: 0 } },
  ].map(habit => ({ ...habit, target: 7, targetApproximate: false })));
});

it("returns an empty success for a vault without habits", async () => {
  expect(await (await get()).json()).toEqual({ from: "2026-09-28", to: "2026-10-04", habits: [] });
});

it.each(["", "from=2026-09-28", "from=2026-02-30&to=2026-03-01", "from=2026-10-04&to=2026-09-28"])("rejects invalid ranges: %s", async query => {
  expect((await get(query)).status).toBe(400);
});

it("does not disguise unreadable definitions as empty history", async () => {
  await store.updateText("Personal/habits.json", () => "broken");
  const response = await get();
  expect(response.ok).toBe(false);
  expect(await response.json()).toHaveProperty("error");
});
