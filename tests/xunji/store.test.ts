import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, mkdir, rm, writeFile, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { VaultStore } from "@/lib/vault/store";
import { dailyRel } from "@/lib/vault/daily";
import { parseFrontmatter } from "@/lib/vault/frontmatter";
import { dbPath } from "@/lib/env";
import { openDb } from "@/lib/stats/db";
import { readDailySources } from "@/lib/vault/daily-schema";
import {
  applyXunjiDay,
  readXunjiState,
  replaceSegment,
  saveXunjiState,
} from "@/lib/xunji/store";

const D = "2026-09-24";
const HABIT = "h_sport001";

let vaultDir: string;
let dataDir: string;

beforeEach(async () => {
  vaultDir = await mkdtemp(path.join(tmpdir(), "xunji-store-vault-"));
  dataDir = await mkdtemp(path.join(tmpdir(), "xunji-store-data-"));
  process.env.VAULT_PATH = vaultDir;
  process.env.DATABASE_PATH = path.join(dataDir, "index.db");
  await mkdir(path.join(vaultDir, "Personal"), { recursive: true });
  await writeFile(
    path.join(vaultDir, "Personal/habits.json"),
    JSON.stringify({ habits: [{ id: HABIT, name: "运动", freq: "daily" }] })
  );
});

afterEach(async () => {
  delete process.env.VAULT_PATH;
  delete process.env.DATABASE_PATH;
  await rm(vaultDir, { recursive: true, force: true });
  await rm(dataDir, { recursive: true, force: true });
});

const appDb = () => path.join(dataDir, "app.db");
const store = () => new VaultStore(vaultDir);
const note = (date: string) =>
  readFile(path.join(vaultDir, dailyRel(date)), "utf8").then(
    raw => (parseFrontmatter(raw).data.habit_notes as Record<string, string>)[HABIT] ?? ""
  );
const habitsFm = (date: string) =>
  readFile(path.join(vaultDir, dailyRel(date)), "utf8").then(
    raw => (parseFrontmatter(raw).data.habits as Record<string, boolean>)[HABIT]
  );

function apply(segment: string, date = D) {
  return applyXunjiDay({
    store: store(), index: dbPath(), appDb: appDb(), date, habit: HABIT, segment,
  });
}

describe("replaceSegment", () => {
  it("手写部分保留,旧 segment 精确摘除后拼新 segment", () => {
    expect(replaceSegment("手动备注;训练 30 分钟", "训练 30 分钟", "训练 45 分钟"))
      .toBe("手动备注;训练 45 分钟");
  });
  it("next 为空时只摘除;prev 为空时纯追加", () => {
    expect(replaceSegment("手动备注;训练 30 分钟", "训练 30 分钟", "")).toBe("手动备注");
    expect(replaceSegment("手动备注", "", "训练 30 分钟")).toBe("手动备注;训练 30 分钟");
  });
});

describe("xunji_state 读写", () => {
  it("无表/无行返回空对象;写入后可读回", () => {
    expect(readXunjiState(appDb())).toEqual({});
    const state = { lastSyncAt: "2026-09-24T10:00:00.000Z", lastResult: "checked_in" as const };
    saveXunjiState(appDb(), state);
    expect(readXunjiState(appDb())).toEqual(state);
  });
});

describe("applyXunjiDay", () => {
  it("当天有训练:打卡 + 备注 = 概要段,来源 xunji", async () => {
    const result = await apply("力量训练 92 分钟(8 动作·32 组·容量 8600kg)");
    expect(result.checkedIn).toBe(true);
    expect(await note(D)).toBe("力量训练 92 分钟(8 动作·32 组·容量 8600kg)");
    expect(await habitsFm(D)).toBe(true);
    const raw = await readFile(path.join(vaultDir, dailyRel(D)), "utf8");
    expect(readDailySources(parseFrontmatter(raw).data, HABIT)).toMatchObject({ xunji: true });
    expect(readXunjiState(appDb()).notes?.[D]).toEqual({ segment: "力量训练 92 分钟(8 动作·32 组·容量 8600kg)" });
  });

  it("重复同步同一数据:备注不重复", async () => {
    await apply("训练 30 分钟");
    await apply("训练 30 分钟");
    expect(await note(D)).toBe("训练 30 分钟");
  });

  it("重拉覆盖:旧概要段被替换而非并列", async () => {
    await apply("力量训练 60 分钟(5 动作·20 组·容量 5000kg)");
    await apply("力量训练 92 分钟(8 动作·32 组·容量 8600kg)");
    expect(await note(D)).toBe("力量训练 92 分钟(8 动作·32 组·容量 8600kg)");
  });

  it("手写备注保留,概要段跟在后面", async () => {
    await apply("训练 30 分钟");
    const { applyFact } = await import("@/lib/vault/intake");
    await applyFact(store(), dbPath(), { kind: "habit", id: HABIT, date: D, done: true, note: "训练 30 分钟;膝盖有点酸", source: "manual" });
    await apply("训练 45 分钟");
    const text = await note(D);
    expect(text).toContain("膝盖有点酸");
    expect(text).toContain("训练 45 分钟");
    expect(text).not.toContain("训练 30 分钟;训练 30 分钟");
  });

  it("训练在训记里被删(重拉为空):纯 xunji 来源的当天记录整体移除", async () => {
    await apply("训练 30 分钟");
    expect(await habitsFm(D)).toBe(true);
    const result = await apply("");
    expect(result.checkedIn).toBe(false);
    const raw = await readFile(path.join(vaultDir, dailyRel(D)), "utf8");
    const data = parseFrontmatter(raw).data;
    expect((data.habits as Record<string, boolean>)[HABIT]).toBeUndefined();
    expect(readDailySources(data, HABIT)).toEqual({});
    const db = openDb(dbPath());
    try {
      expect(db.prepare("SELECT * FROM habit_checks WHERE date=? AND habit=?").all(D, HABIT)).toEqual([]);
    } finally {
      db.close();
    }
  });

  it("重拉为空但有手写文本:保留记录与文本,仅摘除概要段", async () => {
    await apply("训练 30 分钟");
    const { applyFact } = await import("@/lib/vault/intake");
    await applyFact(store(), dbPath(), { kind: "habit", id: HABIT, date: D, noteOnly: true, note: "训练 30 分钟;膝盖有点酸" });
    const result = await apply("");
    expect(result.checkedIn).toBe(false);
    expect(await note(D)).toBe("膝盖有点酸");
    expect(await habitsFm(D)).toBe(false);
  });

  it("重拉为空但已有手动打卡来源:保留打卡", async () => {
    const { applyFact } = await import("@/lib/vault/intake");
    await applyFact(store(), dbPath(), { kind: "habit", id: HABIT, date: D, done: true, source: "manual" });
    await apply("训练 30 分钟");
    const result = await apply("");
    expect(result.checkedIn).toBe(false);
    expect(await habitsFm(D)).toBe(true);
  });

  it("notes 只保留最近 14 个日期", async () => {
    const notes: Record<string, { segment: string }> = {};
    for (let i = 1; i <= 16; i++) {
      notes[`2026-08-${String(i).padStart(2, "0")}`] = { segment: "x" };
    }
    saveXunjiState(appDb(), { notes });
    await apply("训练 30 分钟");
    const keys = Object.keys(readXunjiState(appDb()).notes ?? {});
    expect(keys.length).toBeLessThanOrEqual(14);
    expect(keys).toContain(D);
  });
});
