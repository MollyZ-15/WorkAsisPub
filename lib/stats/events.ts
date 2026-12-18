import dayjs from "dayjs";
import { openDb } from "./db";

/** 事件索引行（people 已解析为数组；days/ongoing 按查询区间与服务器当天计算）。 */
export interface EventRow {
  goalId?: string | null;
  id: string;
  type: string;
  title: string;
  start: string;
  end: string | null;
  people: string[] | null;
  note: string | null;
  /** 事件与查询区间 [from, to] 的交集天数。 */
  days: number;
  /** start <= today <= COALESCE(end, start)（today 为服务器当天）。 */
  ongoing: boolean;
}

type RawRow = { id: string; type: string; title: string; start: string; end: string | null; people: string | null; note: string | null; goalId: string | null };

function toEventRow(raw: RawRow, from: string, to: string, today: string): EventRow {
  const effectiveEnd = raw.end ?? raw.start;
  const overlapStart = raw.start > from ? raw.start : from;
  const overlapEnd = effectiveEnd < to ? effectiveEnd : to;
  let people: string[] | null = null;
  if (raw.people !== null) {
    try {
      const parsed: unknown = JSON.parse(raw.people);
      if (Array.isArray(parsed) && parsed.every(p => typeof p === "string")) people = parsed as string[];
    } catch { people = null; }
  }
  return {
    id: raw.id, type: raw.type, title: raw.title,
    start: raw.start, end: raw.end, people, note: raw.note, ...(raw.goalId !== null ? { goalId: raw.goalId } : {}),
    days: dayjs(overlapEnd).diff(overlapStart, "day") + 1,
    ongoing: raw.start <= today && today <= effectiveEnd,
  };
}

/** 与区间 [from, to] 有交集的事件（start <= to AND COALESCE(end,start) >= from），按 start、id 升序。 */
export function listEvents(dbPath: string, from: string, to: string): EventRow[] {
  const db = openDb(dbPath);
  try {
    const rows = db.prepare(
      "SELECT * FROM events WHERE start <= ? AND COALESCE(end, start) >= ? ORDER BY start, id"
    ).all(to, from) as RawRow[];
    const today = dayjs().format("YYYY-MM-DD");
    return rows.map(r => toEventRow(r, from, to, today));
  } finally {
    db.close();
  }
}

/** listEvents 的类型过滤版（目标贡献区按 event type 取事件流）。 */
export function listEventsByType(dbPath: string, type: string, from: string, to: string): EventRow[] {
  const db = openDb(dbPath);
  try {
    const rows = db.prepare(
      "SELECT * FROM events WHERE type = ? AND start <= ? AND COALESCE(end, start) >= ? ORDER BY start, id"
    ).all(type, to, from) as RawRow[];
    const today = dayjs().format("YYYY-MM-DD");
    return rows.map(r => toEventRow(r, from, to, today));
  } finally {
    db.close();
  }
}

/** 按事件个数计（多日事件 = 1）：start 落在 [from, to] 内且 type 在 types 中的事件数。 */
export function countEvents(dbPath: string, types: string[], from: string, to: string, goalId?: string): number {
  if (types.length === 0) return 0;
  const db = openDb(dbPath);
  try {
    const placeholders = types.map(() => "?").join(", ");
    const row = db.prepare(
      `SELECT COUNT(*) AS n FROM events WHERE type IN (${placeholders}) AND start >= ? AND start <= ?${goalId !== undefined ? " AND (goalId IS NULL OR goalId = ?)" : ""}`
    ).get(...types, from, to, ...(goalId !== undefined ? [goalId] : [])) as { n: number };
    return row.n;
  } finally {
    db.close();
  }
}
