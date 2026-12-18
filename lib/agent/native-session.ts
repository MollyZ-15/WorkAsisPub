import { mkdirSync } from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";

/**
 * 应用会话 → 原生 dsh 会话的映射(app.db)。
 * 后台消费者(聊天/复盘/书籍/成就/开场白)按应用 sessionId 复用同一个
 * 原生会话,保留各自的上下文;原生侧的历史即权威历史。
 */

function openDb(dbPath: string): Database.Database {
  if (dbPath !== ":memory:") {
    mkdirSync(path.dirname(path.resolve(dbPath)), { recursive: true });
  }
  const db = new Database(dbPath);
  db.pragma("journal_mode = WAL");
  db.exec(`
    CREATE TABLE IF NOT EXISTS ai_native_sessions (
      app_session_id TEXT PRIMARY KEY,
      native_session_id TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
  `);
  return db;
}

/** 取应用会话对应的原生会话 id;没有则调 create() 建一个并记下。 */
export async function nativeSessionFor(
  appDb: string,
  appSessionId: string,
  create: () => Promise<string>,
): Promise<string> {
  const db = openDb(appDb);
  try {
    const row = db
      .prepare("SELECT native_session_id FROM ai_native_sessions WHERE app_session_id = ?")
      .get(appSessionId) as { native_session_id: string } | undefined;
    if (row !== undefined) return row.native_session_id;
    const nativeId = await create();
    db.prepare(
      "INSERT INTO ai_native_sessions (app_session_id, native_session_id, created_at) VALUES (?, ?, ?)",
    ).run(appSessionId, nativeId, new Date().toISOString());
    return nativeId;
  } finally {
    db.close();
  }
}
