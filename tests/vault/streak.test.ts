import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { VaultStore } from "@/lib/vault/store";
import { recordStreak } from "@/lib/vault/daily";
import { DailyNotes } from "./fact-fixture";

let dir: string;
let store: VaultStore;
let daily: DailyNotes;

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "vault-streak-"));
  store = new VaultStore(dir);
  daily = new DailyNotes(store);
  await store.updateText("Personal/habits.json", () => JSON.stringify({ habits: [
    { id: "h_sport001", name: "运动" }, { id: "h_read0001", name: "阅读" },
  ] }));
});
afterEach(() => rm(dir, { recursive: true, force: true }));

describe("recordStreak", () => {
  it("无记录时返回 0", async () => {
    expect(await recordStreak(store, "2026-09-08")).toBe(0);
  });

  it("连续有记录的天数从 today 向前计算", async () => {
    await daily.checkHabit("2026-09-06", "h_sport001", true);
    await daily.appendNote("2026-09-07", "写了小记");
    await daily.checkHabit("2026-09-08", "h_read0001", true);
    expect(await recordStreak(store, "2026-09-08")).toBe(3);
  });

  it("today 还没记录时从昨天起算", async () => {
    await daily.checkHabit("2026-09-06", "h_sport001", true);
    await daily.checkHabit("2026-09-07", "h_sport001", true);
    expect(await recordStreak(store, "2026-09-08")).toBe(2);
  });

  it("断档即停；只有骨架（无打卡无小记）不算记录", async () => {
    await daily.checkHabit("2026-09-05", "h_sport001", true);
    // 09-06 断档
    await daily.ensure("2026-09-07"); // 只有骨架，不算记录
    await daily.checkHabit("2026-09-08", "h_sport001", true);
    expect(await recordStreak(store, "2026-09-08")).toBe(1);
  });

  it("habits 全 false 且无小记不算记录", async () => {
    await daily.checkHabit("2026-09-07", "h_sport001", false);
    expect(await recordStreak(store, "2026-09-08")).toBe(0);
  });
});
