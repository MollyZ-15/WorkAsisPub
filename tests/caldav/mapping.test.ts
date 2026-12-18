import { mkdtempSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  openCaldavDb,
  upsertMapping,
  getMapping,
  getMappingByHref,
  deleteMapping,
  listMappings,
  listEventPlanIds,
  snapshotHashOf,
  readCaldavState,
  saveCaldavState,
  type ItemMapping,
} from "@/lib/caldav/mapping";
import type { TaskPlan } from "@/lib/taskbook/types";

let dir: string;
let dbPath: string;

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "caldav-mapping-"));
  dbPath = path.join(dir, "app.db");
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const sample: ItemMapping = {
  planId: "plan-1",
  collectionUrl: "https://caldav.icloud.com/123/calendars/work/",
  objectHref: "https://caldav.icloud.com/123/calendars/work/a.ics",
  uid: "a-1",
  etag: '"etag-1"',
  direction: "pulled",
  snapshotHash: "hash-1",
  recurrenceId: null,
};

describe("openCaldavDb", () => {
  it("建表幂等:重复打开不报错", () => {
    const db1 = openCaldavDb(dbPath);
    db1.close();
    const db2 = openCaldavDb(dbPath);
    db2.close();
    expect(existsSync(dbPath)).toBe(true);
  });
});

describe("映射 CRUD", () => {
  it("upsert 后按 planId 与 href 都能取回;重复 upsert 覆盖", () => {
    const db = openCaldavDb(dbPath);
    upsertMapping(db, sample);
    expect(getMapping(db, "plan-1")).toEqual(sample);
    expect(getMappingByHref(db, sample.objectHref)).toEqual(sample);

    const updated = { ...sample, etag: '"etag-2"', snapshotHash: "hash-2" };
    upsertMapping(db, updated);
    expect(getMapping(db, "plan-1")).toEqual(updated);
    expect(listMappings(db)).toHaveLength(1);
    db.close();
  });

  it("getMapping/getMappingByHref 未命中返回 null", () => {
    const db = openCaldavDb(dbPath);
    expect(getMapping(db, "nope")).toBeNull();
    expect(getMappingByHref(db, "nope")).toBeNull();
    db.close();
  });

  it("deleteMapping 删除;listMappings 返回全部", () => {
    const db = openCaldavDb(dbPath);
    upsertMapping(db, sample);
    upsertMapping(db, { ...sample, planId: "plan-2", objectHref: "https://x/b.ics", uid: "b-1", direction: "pushed", recurrenceId: "2026-09-11" });
    expect(listMappings(db).map((m) => m.planId).sort()).toEqual(["plan-1", "plan-2"]);
    deleteMapping(db, "plan-1");
    expect(getMapping(db, "plan-1")).toBeNull();
    expect(listMappings(db)).toHaveLength(1);
    db.close();
  });
});

describe("listEventPlanIds", () => {
  it("只返回拉取自事件集合的 planId;提醒、pushed 事件、缺 kind 的旧行都不算", () => {
    const db = openCaldavDb(dbPath);
    upsertMapping(db, { ...sample, planId: "pulled-event", kind: "event", direction: "pulled" });
    upsertMapping(db, { ...sample, planId: "pulled-todo", objectHref: "https://x/t.ics", uid: "t-1", kind: "todo", direction: "pulled" });
    upsertMapping(db, { ...sample, planId: "pushed-event", objectHref: "https://x/p.ics", uid: "p-1", kind: "event", direction: "pushed" });
    upsertMapping(db, { ...sample, planId: "legacy", objectHref: "https://x/l.ics", uid: "l-1" });
    db.close();
    expect(listEventPlanIds(dbPath)).toEqual(["pulled-event"]);
  });

  it("库不存在时返回空数组", () => {
    expect(listEventPlanIds(path.join(dir, "missing", "app.db"))).toEqual([]);
  });
});

describe("snapshotHashOf", () => {
  const plan: TaskPlan = {
    id: "p1",
    goal: null,
    parentId: null,
    title: "标题",
    notes: "备注",
    schedule: { precision: "day", start: "2026-09-11", end: "2026-09-11" },
    state: "todo",
  };

  it("同内容稳定同 hash,与键序无关", () => {
    const a = snapshotHashOf(plan);
    const b = snapshotHashOf({ ...plan, schedule: { end: "2026-09-11", precision: "day", start: "2026-09-11" } as TaskPlan["schedule"] });
    expect(a).toBe(b);
  });

  it("title/notes/schedule/state 任一变化 hash 变化", () => {
    const base = snapshotHashOf(plan);
    expect(snapshotHashOf({ ...plan, title: "改" })).not.toBe(base);
    expect(snapshotHashOf({ ...plan, notes: "改" })).not.toBe(base);
    expect(snapshotHashOf({ ...plan, schedule: { precision: "none" } })).not.toBe(base);
    expect(snapshotHashOf({ ...plan, state: "done" })).not.toBe(base);
  });

  it("无关字段(id/origin/inPool/completedAt)变化不影响 hash", () => {
    const base = snapshotHashOf(plan);
    expect(snapshotHashOf({ ...plan, id: "p2", origin: "apple", inPool: true })).toBe(base);
  });
});

describe("连接 state", () => {
  it("未配置时读出空对象;保存后可读回", () => {
    expect(readCaldavState(dbPath)).toEqual({});
    saveCaldavState(dbPath, { configured: true, paused: false, selectedCollections: ["https://x/"], log: ["a"] });
    expect(readCaldavState(dbPath)).toEqual({ configured: true, paused: false, selectedCollections: ["https://x/"], log: ["a"] });
  });

  it("log 超过 20 条时保留最新 20 条", () => {
    const log = Array.from({ length: 25 }, (_, i) => `entry-${i}`);
    saveCaldavState(dbPath, { log });
    const state = readCaldavState(dbPath);
    expect(state.log).toHaveLength(20);
    expect(state.log![0]).toBe("entry-5");
    expect(state.log!.at(-1)).toBe("entry-24");
  });

  it("缺省 log 不被注入", () => {
    saveCaldavState(dbPath, { configured: true });
    expect(readCaldavState(dbPath).log).toBeUndefined();
  });
});
