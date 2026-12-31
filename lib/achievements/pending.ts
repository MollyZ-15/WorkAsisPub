import { mkdirSync } from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { DEFAULT_DOMAIN, readDomain, type Domain } from "../mode";

/**
 * 成就待确认队列(spec §4.4):AI 提取/目标达成的新成就先进队列(app.db),
 * 「上墙」才落 vault Achievements/;「忽略」记录 fingerprint,同类不再提议。
 * 未确认的成就不写 vault 文件。
 * achievement_dismissals 是「不再提议」登记:忽略与手动上墙都记入这里。
 *
 * 队列是候选归属的权威来源之一(design.md D2)：候选入队时带上 domain,
 * 等待确认时按来源域展示；上墙可由用户明确指定最终归属，不重新猜测。
 */

export type CandidateKind = "ai" | "goal";
export type CandidateStatus = "pending" | "confirmed" | "dismissed";

export interface AchievementCandidate {
  id: string;
  kind: CandidateKind;
  title: string;
  /** 成就发生日期,YYYY-MM-DD */
  date: string;
  /** AI 注解(目标达成为系统说明) */
  note: string;
  /** 来源:小记摘录或目标名 */
  source: string;
  goal?: string;
  habit?: string;
  /** 去重键:kind + 规范化标题(目标类为规范化目标名) */
  fingerprint: string;
  status: CandidateStatus;
  createdAt: string;
  /** 待确认时为入队归属，确认后记录用户选定的最终归属。缺省 life。 */
  domain: Domain;
}

function openPendingDb(dbPath: string): Database.Database {
  if (dbPath !== ":memory:") {
    mkdirSync(path.dirname(path.resolve(dbPath)), { recursive: true });
  }
  const db = new Database(dbPath);
  db.pragma("journal_mode = WAL");
  db.exec(`
    CREATE TABLE IF NOT EXISTS achievement_candidates (
      id TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      title TEXT NOT NULL,
      date TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      source TEXT NOT NULL DEFAULT '',
      goal TEXT,
      habit TEXT,
      fingerprint TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      created_at TEXT NOT NULL,
      resolved_at TEXT,
      domain TEXT NOT NULL DEFAULT 'life'
    );
    CREATE TABLE IF NOT EXISTS achievement_dismissals (
      fingerprint TEXT PRIMARY KEY,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS achievement_meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
  `);
  // 归属列是后加的(design.md D3):既有库用带默认值的 ADD COLUMN 补齐,
  // 既有行靠 DEFAULT 'life' 自动成立,不跑任何 UPDATE 回填。
  const cols = db.prepare("PRAGMA table_info(achievement_candidates)").all() as { name: string }[];
  if (!cols.some((c) => c.name === "domain")) {
    db.exec("ALTER TABLE achievement_candidates ADD COLUMN domain TEXT NOT NULL DEFAULT 'life'");
  }
  return db;
}

interface Row {
  id: string;
  kind: string;
  title: string;
  date: string;
  note: string;
  source: string;
  goal: string | null;
  habit: string | null;
  fingerprint: string;
  status: string;
  created_at: string;
  domain?: string | null;
}

function toCandidate(r: Row): AchievementCandidate {
  return {
    id: r.id,
    kind: r.kind === "goal" ? "goal" : "ai",
    title: r.title,
    date: r.date,
    note: r.note,
    source: r.source,
    ...(r.goal !== null && r.goal !== "" ? { goal: r.goal } : {}),
    ...(r.habit !== null && r.habit !== "" ? { habit: r.habit } : {}),
    fingerprint: r.fingerprint,
    domain: readDomain(r.domain),
    status:
      r.status === "confirmed"
        ? "confirmed"
        : r.status === "dismissed"
          ? "dismissed"
          : "pending",
    createdAt: r.created_at,
  };
}

/** fingerprint 是否已见过(任意状态的候选或已忽略)——见过即不再提议。 */
export function fingerprintSeen(dbPath: string, fingerprint: string): boolean {
  const db = openPendingDb(dbPath);
  try {
    const cand = db
      .prepare("SELECT 1 AS x FROM achievement_candidates WHERE fingerprint = ?")
      .get(fingerprint);
    if (cand !== undefined) return true;
    const dis = db
      .prepare("SELECT 1 AS x FROM achievement_dismissals WHERE fingerprint = ?")
      .get(fingerprint);
    return dis !== undefined;
  } finally {
    db.close();
  }
}

/**
 * 入队候选;fingerprint 已见过时返回 null(不再提议)。
 * domain 缺省为 Life —— 未标注来源的调用方都还在生活侧。
 */
export function addCandidate(
  dbPath: string,
  input: Omit<AchievementCandidate, "id" | "status" | "createdAt" | "domain"> & {
    domain?: Domain;
  }
): AchievementCandidate | null {
  const db = openPendingDb(dbPath);
  try {
    const seen = db
      .prepare(
        `SELECT (SELECT COUNT(*) FROM achievement_candidates WHERE fingerprint = ?) +
                (SELECT COUNT(*) FROM achievement_dismissals WHERE fingerprint = ?) AS n`
      )
      .get(input.fingerprint, input.fingerprint) as { n: number };
    if (seen.n > 0) return null;
    const id = `${input.kind}:${Date.now().toString(36)}:${Math.random()
      .toString(36)
      .slice(2, 8)}`;
    const createdAt = new Date().toISOString();
    const domain = readDomain(input.domain ?? DEFAULT_DOMAIN);
    db.prepare(
      `INSERT INTO achievement_candidates
         (id, kind, title, date, note, source, goal, habit, fingerprint, status, created_at, domain)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`
    ).run(
      id,
      input.kind,
      input.title,
      input.date,
      input.note,
      input.source,
      input.goal ?? null,
      input.habit ?? null,
      input.fingerprint,
      createdAt,
      domain
    );
    return { ...input, domain, id, status: "pending", createdAt };
  } finally {
    db.close();
  }
}

/**
 * 待确认列表,新的在前。
 *
 * `domain` 缺省 `"all"`(纯读取,不替调用方做归属决定)。**面向某个模式的界面
 * 必须显式传当前模式**,否则会把另一域的候选摆到用户面前。
 */
export function listPending(
  dbPath: string,
  domain: Domain | "all" = "all"
): AchievementCandidate[] {
  const db = openPendingDb(dbPath);
  try {
    const rows = (
      domain === "all"
        ? db
            .prepare(
              "SELECT * FROM achievement_candidates WHERE status = 'pending' AND kind = 'ai' ORDER BY created_at DESC"
            )
            .all()
        : db
            .prepare(
              "SELECT * FROM achievement_candidates WHERE status = 'pending' AND kind = 'ai' AND domain = ? ORDER BY created_at DESC"
            )
            .all(domain)
    ) as Row[];
    return rows.map(toCandidate);
  } finally {
    db.close();
  }
}

export function getCandidate(
  dbPath: string,
  id: string
): AchievementCandidate | null {
  const db = openPendingDb(dbPath);
  try {
    const row = db
      .prepare("SELECT * FROM achievement_candidates WHERE id = ?")
      .get(id) as Row | undefined;
    return row === undefined ? null : toCandidate(row);
  } finally {
    db.close();
  }
}

export function markStatus(
  dbPath: string,
  id: string,
  status: "confirmed" | "dismissed",
  confirmedDomain?: Domain,
): void {
  const db = openPendingDb(dbPath);
  try {
    db.prepare(
      "UPDATE achievement_candidates SET status = ?, resolved_at = ?, domain = COALESCE(?, domain) WHERE id = ?"
    ).run(status, new Date().toISOString(), status === "confirmed" ? confirmedDomain ?? null : null, id);
    if (status === "dismissed") {
      const row = db
        .prepare("SELECT fingerprint FROM achievement_candidates WHERE id = ?")
        .get(id) as { fingerprint: string } | undefined;
      if (row !== undefined) {
        db.prepare(
          "INSERT OR IGNORE INTO achievement_dismissals (fingerprint, created_at) VALUES (?, ?)"
        ).run(row.fingerprint, new Date().toISOString());
      }
    }
  } finally {
    db.close();
  }
}

/**
 * 登记「不再提议」的 fingerprint。手动添加的成就也走这里——
 * 它不进候选队列,不登记的话同标题还会被 AI 再提议一次。
 */
export function recordSeenFingerprint(dbPath: string, fingerprint: string): void {
  const db = openPendingDb(dbPath);
  try {
    db.prepare(
      "INSERT OR IGNORE INTO achievement_dismissals (fingerprint, created_at) VALUES (?, ?)"
    ).run(fingerprint, new Date().toISOString());
  } finally {
    db.close();
  }
}

export function getMeta(dbPath: string, key: string): string | null {
  const db = openPendingDb(dbPath);
  try {
    const row = db
      .prepare("SELECT value FROM achievement_meta WHERE key = ?")
      .get(key) as { value: string } | undefined;
    return row?.value ?? null;
  } finally {
    db.close();
  }
}

export function setMeta(dbPath: string, key: string, value: string): void {
  const db = openPendingDb(dbPath);
  try {
    db.prepare(
      `INSERT INTO achievement_meta (key, value) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`
    ).run(key, value);
  } finally {
    db.close();
  }
}
