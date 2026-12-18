import { mkdirSync } from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { readDomain, type Domain, type DomainFilter } from "@/lib/mode";

/**
 * 对话记录存储（应用数据，落 SQLite 而非 vault）。与统计索引库分文件：
 * 索引库删掉可无损重建，对话记录不可重建，必须分开。
 *
 * 会话带归属（spec work-mode/domain-isolation）：发起会话时在哪个模式，这个
 * 会话就属于哪个域。归属只看**发起入口**，之后从另一个模式继续说话不改变它。
 */

export type ChatRole = "user" | "assistant";

export interface ChatMessage {
  id: number;
  sessionId: string;
  role: ChatRole;
  content: string;
  ts: string;
  read: boolean;
}

export interface ChatSession {
  id: string;
  createdAt: string;
  lastAt: string;
  /** 最近一条消息的开头，供会话列表预览 */
  preview: string;
  domain: Domain;
}

function openChatDb(dbPath: string): Database.Database {
  if (dbPath !== ":memory:") {
    mkdirSync(path.dirname(path.resolve(dbPath)), { recursive: true });
  }
  const db = new Database(dbPath);
  db.pragma("journal_mode = WAL");
  db.exec(`
    CREATE TABLE IF NOT EXISTS chat_sessions (
      id TEXT PRIMARY KEY,
      created_at TEXT NOT NULL,
      last_at TEXT NOT NULL,
      domain TEXT NOT NULL DEFAULT 'life'
    );
    CREATE TABLE IF NOT EXISTS chat_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id TEXT NOT NULL REFERENCES chat_sessions(id),
      role TEXT NOT NULL,
      content TEXT NOT NULL,
      ts TEXT NOT NULL,
      read INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_chat_messages_session
      ON chat_messages (session_id, id);
  `);
  // 归属列后加：既有库靠 ADD COLUMN 的默认值补齐（'life'），无 UPDATE 回填。
  const columns = db.prepare("PRAGMA table_info(chat_sessions)").all() as { name: string }[];
  if (!columns.some((column) => column.name === "domain")) {
    db.exec("ALTER TABLE chat_sessions ADD COLUMN domain TEXT NOT NULL DEFAULT 'life'");
  }
  return db;
}

/** 归属筛选的 SQL 片段（`"all"` 与缺省不过滤）。 */
function domainClause(domain: DomainFilter, column = "domain"): { sql: string; params: unknown[] } {
  return domain === "all" ? { sql: "", params: [] } : { sql: ` AND ${column} = ?`, params: [domain] };
}

interface MessageRow {
  id: number;
  session_id: string;
  role: string;
  content: string;
  ts: string;
  read: number;
}

function toMessage(r: MessageRow): ChatMessage {
  return {
    id: r.id,
    sessionId: r.session_id,
    role: r.role === "assistant" ? "assistant" : "user",
    content: r.content,
    ts: r.ts,
    read: r.read === 1,
  };
}

/**
 * 追加一条消息并维护会话行（首次发言建会话）。返回写入的消息。
 *
 * `domain` 只在**建会话**那一次生效：会话已存在时归属不被改写——
 * 归属说的是这个会话从哪儿发起，不是最后一条消息从哪儿发。
 */
export function appendMessage(
  dbPath: string,
  sessionId: string,
  role: ChatRole,
  content: string,
  domain: Domain = "life"
): ChatMessage {
  const db = openChatDb(dbPath);
  try {
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO chat_sessions (id, created_at, last_at, domain) VALUES (?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET last_at = excluded.last_at`
    ).run(sessionId, now, now, domain);
    // 用户消息天然已读；assistant 消息进来即未读（打开聊天面板时才标记）
    const info = db
      .prepare(
        "INSERT INTO chat_messages (session_id, role, content, ts, read) VALUES (?, ?, ?, ?, ?)"
      )
      .run(sessionId, role, content, now, role === "user" ? 1 : 0);
    return {
      id: Number(info.lastInsertRowid),
      sessionId,
      role,
      content,
      ts: now,
      read: role === "user",
    };
  } finally {
    db.close();
  }
}

/** 会话全部消息（按写入顺序）。 */
export function listMessages(dbPath: string, sessionId: string): ChatMessage[] {
  const db = openChatDb(dbPath);
  try {
    const rows = db
      .prepare(
        "SELECT * FROM chat_messages WHERE session_id = ? ORDER BY id"
      )
      .all(sessionId) as MessageRow[];
    return rows.map(toMessage);
  } finally {
    db.close();
  }
}

/** 会话列表，最近活跃的在前。按归属过滤：某个域只看该域会话。 */
export function listSessions(dbPath: string, domain: DomainFilter = "all"): ChatSession[] {
  const db = openChatDb(dbPath);
  try {
    const filter = domainClause(domain, "s.domain");
    const rows = db
      .prepare(
        `SELECT s.id, s.created_at, s.last_at, s.domain,
                (SELECT content FROM chat_messages m
                  WHERE m.session_id = s.id ORDER BY m.id DESC LIMIT 1) AS preview
         FROM chat_sessions s WHERE 1=1${filter.sql}
         ORDER BY s.last_at DESC, s.rowid DESC`
      )
      .all(...filter.params) as Array<{ id: string; created_at: string; last_at: string; preview: string | null; domain?: string | null }>;
    return rows.map((r) => ({
      id: r.id,
      createdAt: r.created_at,
      lastAt: r.last_at,
      preview: (r.preview ?? "").slice(0, 40),
      domain: readDomain(r.domain),
    }));
  } finally {
    db.close();
  }
}

/**
 * 某个应用会话的归属。会话还不存在时返回 `null`——「没有这个会话」与
 * 「这个会话属于 Life」是两件事，跨域校验要能区分：前者照旧返回空历史，
 * 后者才该被挡。
 */
export function findSessionDomain(dbPath: string, sessionId: string): Domain | null {
  const db = openChatDb(dbPath);
  try {
    const row = db.prepare("SELECT domain FROM chat_sessions WHERE id = ?").get(sessionId) as
      | { domain?: string | null }
      | undefined;
    return row === undefined ? null : readDomain(row.domain);
  } finally {
    db.close();
  }
}

/**
 * 未读 assistant 消息数（cron 开场白等推送进来即未读 → 入口红点）。
 * 按归属算：生活模式的入口不为工作会话亮红点。
 */
export function unreadCount(dbPath: string, domain: DomainFilter = "all"): number {
  const db = openChatDb(dbPath);
  try {
    const filter = domainClause(domain, "s.domain");
    const row = db
      .prepare(
        `SELECT COUNT(*) AS n FROM chat_messages m
           JOIN chat_sessions s ON s.id = m.session_id
          WHERE m.role = 'assistant' AND m.read = 0${filter.sql}`
      )
      .get(...filter.params) as { n: number };
    return row.n;
  } finally {
    db.close();
  }
}

/** 把某会话的 assistant 消息全部标记已读（打开聊天面板时调用）。 */
export function markSessionRead(dbPath: string, sessionId: string): void {
  const db = openChatDb(dbPath);
  try {
    db.prepare(
      "UPDATE chat_messages SET read = 1 WHERE session_id = ? AND role = 'assistant'"
    ).run(sessionId);
  } finally {
    db.close();
  }
}
