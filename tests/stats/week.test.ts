import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { VaultStore } from "@/lib/vault/store";
import { DailyNotes } from "../vault/fact-fixture";
import { rebuildIndex } from "@/lib/stats/habits";
import { weekRhythm } from "@/lib/stats/week";

let vaultDir: string;
let dbPath: string;

beforeEach(async () => {
  vaultDir = await mkdtemp(path.join(tmpdir(), "week-vault-"));
  const dataDir = await mkdtemp(path.join(tmpdir(), "week-data-"));
  dbPath = path.join(dataDir, "index.db");
});
afterEach(async () => {
  await rm(vaultDir, { recursive: true, force: true });
  await rm(path.dirname(dbPath), { recursive: true, force: true });
});

describe("weekRhythm", () => {
  it("返回周一到周日 7 天，count 为当日完成打卡数，未来日期为 0 且 isFuture", async () => {
    // 2026-09-09 是周三；所在周为 09-07(一) ~ 09-13(日)
    const daily = new DailyNotes(new VaultStore(vaultDir));
    const store = new VaultStore(vaultDir);
    await store.updateText("Personal/habits.json", () => JSON.stringify({ habits: [
      { id: "h_sport001", name: "运动" }, { id: "h_read0001", name: "阅读" },
    ] }));
    await daily.checkHabit("2026-09-07", "h_sport001", true);
    await daily.checkHabit("2026-09-07", "h_read0001", true);
    await daily.checkHabit("2026-09-09", "h_sport001", true);
    await daily.checkHabit("2026-09-09", "h_read0001", false);
    await rebuildIndex(store, dbPath);

    const days = weekRhythm(dbPath, "2026-09-09");
    expect(days.map((d) => d.date)).toEqual([
      "2026-09-07",
      "2026-09-08",
      "2026-09-09",
      "2026-09-10",
      "2026-09-11",
      "2026-09-12",
      "2026-09-13",
    ]);
    expect(days[0].count).toBe(2);
    expect(days[1].count).toBe(0);
    expect(days[2].count).toBe(1); // done=1 才计入
    expect(days[2].isToday).toBe(true);
    expect(days[3].isFuture).toBe(true);
    expect(days[3].count).toBe(0);
    expect(days[6].isFuture).toBe(true);
  });

  it("on Monday reads the previous Sunday and keeps the two weeks separate across a year boundary", async () => {
    const store = new VaultStore(vaultDir);
    const daily = new DailyNotes(store);
    await store.updateText("Personal/habits.json", () => JSON.stringify({
      habits: [{ id: "h_sport001", name: "运动" }],
    }));
    await daily.checkHabit("2026-01-04", "h_sport001", true);
    await daily.checkHabit("2026-01-05", "h_sport001", true);
    await rebuildIndex(store, dbPath);

    const previous = weekRhythm(dbPath, "2026-01-05", "2025-12-29");
    expect(previous).toHaveLength(7);
    expect(previous[0]).toEqual({ date: "2025-12-29", count: 0, isToday: false, isFuture: false });
    expect(previous[6]).toEqual({ date: "2026-01-04", count: 1, isToday: false, isFuture: false });
    expect(weekRhythm(dbPath, "2026-01-05")[0]).toEqual({
      date: "2026-01-05", count: 1, isToday: true, isFuture: false,
    });
  });
});
