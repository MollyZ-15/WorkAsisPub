import { beforeEach, afterEach, describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { VaultStore } from "@/lib/vault/store";
import { dailyRel } from "@/lib/vault/daily";
import { refreshFactIndex, writeDailyFact } from "@/lib/vault/records";
import { rebuildIndex } from "@/lib/stats/habits";
import { openDb } from "@/lib/stats/db";

let dir: string, dbPath: string, store: VaultStore;

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "vault-events-"));
  dbPath = path.join(dir, "index.db");
  store = new VaultStore(dir);
});
afterEach(() => rm(dir, { recursive: true, force: true }));

type EventRow = { id: string; type: string; title: string; start: string; end: string | null; people: string | null; note: string | null };
function readRows(p: string): EventRow[] {
  const db = openDb(p);
  try {
    return db.prepare("SELECT id, type, title, start, end, people, note FROM events ORDER BY id").all() as EventRow[];
  } finally {
    db.close();
  }
}

describe("events 索引", () => {
  it("writeDailyFact 写入的事件经 refreshFactIndex 落进 events 表", async () => {
    await writeDailyFact(store, { date: "2026-09-01", operationId: "a", fact: { kind: "event", action: "add", id: "ev-1", type: "travel", title: "川西自驾", start: "2026-09-01", end: "2026-09-05", people: ["小张", "小李"], note: "带上相机" } });
    await writeDailyFact(store, { date: "2026-09-02", operationId: "b", fact: { kind: "event", action: "add", id: "ev-2", type: "social", title: "火锅", start: "2026-09-02" } });
    await refreshFactIndex(store, dbPath);
    expect(readRows(dbPath)).toEqual([
      { id: "ev-1", type: "travel", title: "川西自驾", start: "2026-09-01", end: "2026-09-05", people: '["小张","小李"]', note: "带上相机" },
      { id: "ev-2", type: "social", title: "火锅", start: "2026-09-02", end: null, people: null, note: null },
    ]);
  });

  it("删除与移动经重建后 events 表同步（DELETE 先清表）", async () => {
    await writeDailyFact(store, { date: "2026-09-01", operationId: "a", fact: { kind: "event", action: "add", id: "ev-1", type: "travel", title: "川西", start: "2026-09-01" } });
    await writeDailyFact(store, { date: "2026-09-02", operationId: "b", fact: { kind: "event", action: "add", id: "ev-2", type: "social", title: "火锅", start: "2026-09-02" } });
    await rebuildIndex(store, dbPath);
    expect(readRows(dbPath)).toHaveLength(2);
    // 移动 ev-1：09-01 → 09-10
    await writeDailyFact(store, { date: "2026-09-10", operationId: "m", fact: { kind: "event", action: "update", id: "ev-1", type: "travel", title: "川西", start: "2026-09-10", fromDate: "2026-09-01" } });
    // 删除 ev-2
    await writeDailyFact(store, { date: "2026-09-02", operationId: "d", fact: { kind: "event", action: "delete", id: "ev-2", fromDate: "2026-09-02" } });
    await rebuildIndex(store, dbPath);
    expect(readRows(dbPath)).toEqual([
      { id: "ev-1", type: "travel", title: "川西", start: "2026-09-10", end: null, people: null, note: null },
    ]);
  });

  it("同一 id 出现在多篇日记时保留日记日期 == start 的那条（其余视为移动残留）", async () => {
    // 真实残留：移动只完成了「写新日记」一半，旧日记留下 start 已指向新日期的副本
    await store.updateText(dailyRel("2026-09-01"), () => "---\nevents:\n  - {id: ev-1, type: travel, title: 残留, start: 2026-09-10}\n---\n");
    await store.updateText(dailyRel("2026-09-10"), () => "---\nevents:\n  - {id: ev-1, type: travel, title: 正式, start: 2026-09-10}\n---\n");
    await rebuildIndex(store, dbPath);
    expect(readRows(dbPath)).toEqual([
      { id: "ev-1", type: "travel", title: "正式", start: "2026-09-10", end: null, people: null, note: null },
    ]);
  });

  it("宽容收集：缺必填字段或非 record 的条目跳过；可选字段形状不对置空", async () => {
    await store.updateText(dailyRel("2026-09-01"), () => [
      "---",
      "events:",
      "  - {id: ok, type: travel, title: 好, start: 2026-09-01, end: 5, people: not-array, note: 7}",
      "  - {id: no-title, type: travel, start: 2026-09-01}",
      "  - {id: no-start, type: travel, title: 缺开始}",
      "  - just-a-string",
      "---",
      "",
    ].join("\n"));
    await rebuildIndex(store, dbPath);
    expect(readRows(dbPath)).toEqual([
      { id: "ok", type: "travel", title: "好", start: "2026-09-01", end: null, people: null, note: null },
    ]);
  });

  it("events 非数组的日记不阻塞索引（该篇跳过事件收集）", async () => {
    await store.updateText(dailyRel("2026-09-01"), () => "---\nevents: {oops: true}\n---\n");
    await store.updateText(dailyRel("2026-09-02"), () => "---\nevents:\n  - {id: ev-2, type: social, title: 火锅, start: 2026-09-02}\n---\n");
    await rebuildIndex(store, dbPath);
    expect(readRows(dbPath)).toEqual([
      { id: "ev-2", type: "social", title: "火锅", start: "2026-09-02", end: null, people: null, note: null },
    ]);
  });

  it("重建幂等：跑两遍结果一致", async () => {
    await store.updateText(dailyRel("2026-09-01"), () => "---\nevents:\n  - {id: ev-1, type: travel, title: 川西, start: 2026-09-01}\n---\n");
    await rebuildIndex(store, dbPath);
    await rebuildIndex(store, dbPath);
    expect(readRows(dbPath)).toHaveLength(1);
  });
});
