import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, rm, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { VaultStore } from "@/lib/vault/store";
import { DailyNotes } from "./fact-fixture";

let dir: string;
let store: VaultStore;
let daily: DailyNotes;

const DATE = "2026-09-08";
const rel = (date: string) => `Daily/${date.slice(0, 4)}/${date.slice(5, 7)}/${date}.md`;

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "vault-daily-"));
  store = new VaultStore(dir);
  daily = new DailyNotes(store);
  await store.updateText("Personal/habits.json", () => JSON.stringify({ habits: [
    { id: "h_sport001", name: "运动" }, { id: "h_read0001", name: "阅读" },
  ] }));
});
afterEach(() => rm(dir, { recursive: true, force: true }));

describe("DailyNotes", () => {
  it("ensure 创建骨架且幂等（第二次不覆盖已有内容）", async () => {
    await daily.ensure(DATE);
    const raw1 = await store.readFile(rel(DATE));
    // 骨架内容：frontmatter 预置位 + 区块标记 + 区标题
    expect(raw1).toContain("habits:");
    expect(raw1).toContain("habit_notes:");
    expect(raw1).toContain("quantities:");
    expect(raw1).toContain("<!-- workasis:media:start -->");
    expect(raw1).toContain("<!-- workasis:media:end -->");
    expect(raw1).toContain("<!-- workasis:notes:start -->");
    expect(raw1).toContain("<!-- workasis:notes:end -->");
    expect(raw1).toContain("## 生活小记");
    expect(raw1).toContain("## 复盘");

    // 模拟已有内容后再 ensure：不覆盖
    const p = path.join(dir, rel(DATE));
    await writeFile(p, raw1 + "\n手写内容\n");
    await daily.ensure(DATE);
    const raw2 = await store.readFile(rel(DATE));
    expect(raw2).toContain("手写内容");
  });

  it("checkHabit 写入 habits 布尔与 habit_notes 备注", async () => {
    await daily.checkHabit(DATE, "h_sport001", true, "练背");
    const raw = await store.readFile(rel(DATE));
    expect(raw).toContain("h_sport001: true");
    expect(raw).toContain("练背");

    await daily.checkHabit(DATE, "h_read0001", false);
    const raw2 = await store.readFile(rel(DATE));
    expect(raw2).toContain("h_read0001: false");
    expect(raw2).toContain("h_sport001: true"); // 之前的打卡保留
  });

  it("appendNote 两次追加都在，且保留 Obsidian 手写行", async () => {
    await daily.appendNote(DATE, "第一条小记");
    await daily.appendNote(DATE, "第二条小记");
    let raw = await store.readFile(rel(DATE));
    expect(raw).toContain("第一条小记");
    expect(raw).toContain("第二条小记");

    // 模拟 Obsidian 手改：在 notes 标记外、生活小记区内手写一行
    const p = path.join(dir, rel(DATE));
    raw = raw.replace("## 复盘", "手写的一行\n\n## 复盘");
    await writeFile(p, raw);
    await daily.appendNote(DATE, "第三条小记");
    const final = await store.readFile(rel(DATE));
    expect(final).toContain("手写的一行");
    expect(final).toContain("第三条小记");
    expect(final).toContain("第一条小记");
  });

  it("readDay 读写一致", async () => {
    await daily.checkHabit(DATE, "h_sport001", true, "练背");
    await daily.checkHabit(DATE, "h_read0001", false);
    await daily.appendNote(DATE, "今天很开心。");
    const day = await daily.readDay(DATE);
    expect(day.habits).toEqual({ h_sport001: true, h_read0001: false });
    expect(day.notes).toContain("今天很开心。");
  });
});
