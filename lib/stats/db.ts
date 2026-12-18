import { mkdirSync } from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";

/**
 * 打开（必要时创建）统计索引库，并确保表结构存在。
 * SQLite 只是 vault 的可重建索引，可随时删除后由 rebuildIndex 重建。
 */
export function openDb(dbPath: string): Database.Database {
  if (dbPath !== ":memory:") {
    mkdirSync(path.dirname(path.resolve(dbPath)), { recursive: true });
  }
  const db = new Database(dbPath);
  db.pragma("journal_mode = WAL");
  db.exec(`
    CREATE TABLE IF NOT EXISTS habit_checks (
      date TEXT NOT NULL,
      habit TEXT NOT NULL,
      done INTEGER NOT NULL,
      note TEXT,
      PRIMARY KEY (date, habit)
    );
    CREATE TABLE IF NOT EXISTS quantities (
      date TEXT NOT NULL,
      name TEXT NOT NULL,
      value REAL NOT NULL,
      PRIMARY KEY (date, name)
    );
    CREATE TABLE IF NOT EXISTS habit_completion (
      date TEXT NOT NULL, habit TEXT NOT NULL,
      sources TEXT NOT NULL, notes TEXT NOT NULL,
      PRIMARY KEY (date, habit)
    );
    CREATE TABLE IF NOT EXISTS event_entries (
      date TEXT NOT NULL, id TEXT NOT NULL, payload TEXT NOT NULL,
      PRIMARY KEY (date, id)
    );
    CREATE INDEX IF NOT EXISTS event_entries_id ON event_entries (id, date);
    CREATE TABLE IF NOT EXISTS habits (
      name TEXT PRIMARY KEY,
      freq_type TEXT NOT NULL DEFAULT 'daily',
      freq_count INTEGER NOT NULL DEFAULT 1
    );
    CREATE TABLE IF NOT EXISTS habit_schedules (
      habit TEXT PRIMARY KEY,
      weekdays TEXT,
      monthdays TEXT
    );
    CREATE TABLE IF NOT EXISTS events (
      id TEXT PRIMARY KEY,
      type TEXT NOT NULL, title TEXT NOT NULL,
      start TEXT NOT NULL, end TEXT,
      people TEXT, note TEXT
    );
  `);
  if (!(db.prepare("PRAGMA table_info(events)").all() as { name: string }[]).some(column => column.name === "goalId")) {
    db.exec("ALTER TABLE events ADD COLUMN goalId TEXT");
  }
  return db;
}
