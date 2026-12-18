/**
 * CalDAV 连接状态与事项映射存储。
 * - caldav_connection:单行 JSON(对齐 lib/bbdc/service.ts 模式),log 上限 20 条。
 * - caldav_items:任务书 plan ↔ 苹果端对象的双向映射。
 */
import Database from "better-sqlite3";
import { existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import type { Schedule, TaskPlan } from "../taskbook/types";
import type { CaldavCollection } from "./client";

export interface ItemMapping {
  planId: string;
  collectionUrl: string;
  objectHref: string;
  uid: string;
  etag: string;
  direction: "pulled" | "pushed";
  snapshotHash: string;
  recurrenceId: string | null;
  /** 集合类型;老库行可能为 null,由 reconcile 回填。 */
  kind?: "event" | "todo" | null;
}

export interface State {
  configured?: boolean;
  paused?: boolean;
  failure?: string;
  message?: string;
  failures?: number;
  nextAttemptAt?: string;
  lastAttemptAt?: string;
  lastSuccessAt?: string;
  selectedCollections?: string[];
  /** diagnose 最近一次拉到的集合清单(未检测为 undefined)。 */
  collections?: CaldavCollection[];
  log?: string[];
}

const LOG_LIMIT = 20;

export function openCaldavDb(dbPath: string): Database.Database {
  mkdirSync(path.dirname(path.resolve(dbPath)), { recursive: true });
  const db = new Database(dbPath);
  db.pragma("journal_mode = WAL");
  db.exec(`CREATE TABLE IF NOT EXISTS caldav_connection (id INTEGER PRIMARY KEY CHECK(id=1), data TEXT NOT NULL)`);
  db.exec(`CREATE TABLE IF NOT EXISTS caldav_items (
    plan_id TEXT PRIMARY KEY,
    collection_url TEXT NOT NULL,
    object_href TEXT NOT NULL,
    uid TEXT NOT NULL,
    etag TEXT NOT NULL,
    direction TEXT NOT NULL CHECK(direction IN ('pulled','pushed')),
    snapshot_hash TEXT NOT NULL,
    recurrence_id TEXT,
    kind TEXT CHECK(kind IN ('event','todo'))
  )`);
  const cols = db.prepare("PRAGMA table_info(caldav_items)").all() as { name: string }[];
  if (!cols.some((c) => c.name === "kind")) db.exec("ALTER TABLE caldav_items ADD COLUMN kind TEXT");
  db.exec(`CREATE TABLE IF NOT EXISTS caldav_event_times (
    plan_id TEXT PRIMARY KEY, account TEXT NOT NULL, collection_url TEXT NOT NULL,
    object_href TEXT NOT NULL, uid TEXT NOT NULL, recurrence_id TEXT, etag TEXT NOT NULL,
    start_date TEXT NOT NULL, start_time TEXT NOT NULL
  )`);
  return db;
}

interface Row {
  plan_id: string;
  collection_url: string;
  object_href: string;
  uid: string;
  etag: string;
  direction: "pulled" | "pushed";
  snapshot_hash: string;
  recurrence_id: string | null;
  kind: "event" | "todo" | null;
}

const toMapping = (r: Row): ItemMapping => ({
  planId: r.plan_id,
  collectionUrl: r.collection_url,
  objectHref: r.object_href,
  uid: r.uid,
  etag: r.etag,
  direction: r.direction,
  snapshotHash: r.snapshot_hash,
  recurrenceId: r.recurrence_id,
  kind: r.kind ?? undefined,
});

export function upsertMapping(db: Database.Database, m: ItemMapping): void {
  db.prepare(
    `INSERT OR REPLACE INTO caldav_items (plan_id, collection_url, object_href, uid, etag, direction, snapshot_hash, recurrence_id, kind)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(m.planId, m.collectionUrl, m.objectHref, m.uid, m.etag, m.direction, m.snapshotHash, m.recurrenceId, m.kind ?? null);
}

export function getMapping(db: Database.Database, planId: string): ItemMapping | null {
  const row = db.prepare("SELECT * FROM caldav_items WHERE plan_id = ?").get(planId) as Row | undefined;
  return row ? toMapping(row) : null;
}

export function getMappingByHref(db: Database.Database, href: string): ItemMapping | null {
  const row = db.prepare("SELECT * FROM caldav_items WHERE object_href = ?").get(href) as Row | undefined;
  return row ? toMapping(row) : null;
}

export function deleteMapping(db: Database.Database, planId: string): void {
  db.prepare("DELETE FROM caldav_event_times WHERE plan_id = ?").run(planId);
  db.prepare("DELETE FROM caldav_items WHERE plan_id = ?").run(planId);
}

export function listMappings(db: Database.Database): ItemMapping[] {
  return (db.prepare("SELECT * FROM caldav_items").all() as Row[]).map(toMapping);
}

/** 只读列出已同步的 planId;库或表不存在返回 [](GET 路径不建库)。 */
export function listSyncedPlanIds(dbPath: string): string[] {
  if (!existsSync(dbPath)) return [];
  const db = new Database(dbPath, { readonly: true, fileMustExist: true });
  try {
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='caldav_items'").get()) return [];
    const cols = db.prepare("PRAGMA table_info(caldav_items)").all() as { name: string }[];
    if (!cols.some((c) => c.name === "kind")) return [];
    return (db.prepare("SELECT plan_id FROM caldav_items WHERE kind = 'event'").all() as { plan_id: string }[]).map((r) => r.plan_id);
  } finally {
    db.close();
  }
}

/** 只读列出拉取自事件集合的 planId;库或表不存在返回 [](GET 路径不建库)。 */
export function listEventPlanIds(dbPath: string): string[] {
  if (!existsSync(dbPath)) return [];
  const db = new Database(dbPath, { readonly: true, fileMustExist: true });
  try {
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='caldav_items'").get()) return [];
    const cols = db.prepare("PRAGMA table_info(caldav_items)").all() as { name: string }[];
    if (!cols.some((c) => c.name === "kind")) return [];
    return (
      db.prepare("SELECT plan_id FROM caldav_items WHERE kind = 'event' AND direction = 'pulled'").all() as {
        plan_id: string;
      }[]
    ).map((r) => r.plan_id);
  } finally {
    db.close();
  }
}

function normalizeSchedule(s: Schedule): unknown {
  switch (s.precision) {
    case "none":
      return { precision: "none" };
    case "month":
    case "day":
      return { end: s.end, precision: s.precision, start: s.start };
  }
}

/** 对 title/notes/schedule/state 的稳定 hash,与对象键序、无关字段无关。 */
export function snapshotHashOf(plan: TaskPlan): string {
  const stable = JSON.stringify({
    notes: plan.notes,
    schedule: normalizeSchedule(plan.schedule),
    state: plan.state,
    title: plan.title,
  });
  return createHash("sha256").update(stable).digest("hex");
}

export function readCaldavState(dbPath: string): State {
  if (!existsSync(dbPath)) return {};
  const db = new Database(dbPath, { readonly: true, fileMustExist: true });
  try {
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='caldav_connection'").get()) return {};
    const row = db.prepare("SELECT data FROM caldav_connection WHERE id=1").get() as { data: string } | undefined;
    return row ? (JSON.parse(row.data) as State) : {};
  } finally {
    db.close();
  }
}

export function saveCaldavState(dbPath: string, state: State): void {
  const trimmed = state.log && state.log.length > LOG_LIMIT ? state.log.slice(-LOG_LIMIT) : state.log;
  const db = openCaldavDb(dbPath);
  try {
    db.transaction(() => {
      const selected = new Set((state.collections ?? []).filter(c => c.kind === "event" && state.selectedCollections?.includes(c.url)).map(c => c.url));
      for (const row of db.prepare("SELECT DISTINCT collection_url FROM caldav_event_times").all() as { collection_url: string }[]) {
        if (!selected.has(row.collection_url)) db.prepare("DELETE FROM caldav_event_times WHERE collection_url=?").run(row.collection_url);
      }
      db.prepare("INSERT OR REPLACE INTO caldav_connection VALUES (1, ?)").run(JSON.stringify({ ...state, log: trimmed }));
    })();
  } finally {
    db.close();
  }
}
