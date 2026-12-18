import { mkdirSync } from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";

/**
 * app.db 里的 app_settings 键值表:小的全局状态(功能开关、各类失效纪元)都落这里。
 * 表结构极小,读写即开即关,不做连接池——调用点都是低频关键路径(登录、登出、策略轮询)。
 */

export function openAppSettings(dbPath: string): Database.Database {
  if (dbPath !== ":memory:") {
    mkdirSync(path.dirname(path.resolve(dbPath)), { recursive: true });
  }
  const db = new Database(dbPath);
  db.pragma("journal_mode = WAL");
  db.exec(`
    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
  `);
  return db;
}

function getValue(db: Database.Database, key: string): string | null {
  const row = db.prepare("SELECT value FROM app_settings WHERE key = ?").get(key) as
    | { value: string }
    | undefined;
  return row === undefined ? null : row.value;
}

function setValue(db: Database.Database, key: string, value: string): void {
  db.prepare("INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, ?)").run(key, value);
}

export function readSetting(dbPath: string, key: string): string | null {
  const db = openAppSettings(dbPath);
  try {
    return getValue(db, key);
  } finally {
    db.close();
  }
}

export function writeSetting(dbPath: string, key: string, value: string): void {
  const db = openAppSettings(dbPath);
  try {
    setValue(db, key, value);
  } finally {
    db.close();
  }
}

/**
 * 单调递增的失效纪元。读到的值必须是非负安全整数,否则抛错——纪元被写坏时
 * 宁可让调用方显式失败,也不要静默当成 0 而把「已失效」误判成「有效」。
 * label 用于错误信息,便于定位是哪个纪元的存储出了问题。
 */
export function readEpoch(dbPath: string, key: string, label: string): number {
  const raw = readSetting(dbPath, key);
  const parsed = raw === null ? 0 : Number(raw);
  if (!Number.isSafeInteger(parsed) || parsed < 0 || raw === "") throw new Error(label);
  return parsed;
}

export function bumpEpoch(dbPath: string, key: string, label: string): number {
  const db = openAppSettings(dbPath);
  try {
    return db
      .transaction(() => {
        const raw = getValue(db, key);
        const current = raw === null ? 0 : Number(raw);
        if (
          !Number.isSafeInteger(current) ||
          current < 0 ||
          raw === "" ||
          current === Number.MAX_SAFE_INTEGER
        ) {
          throw new Error(label);
        }
        const next = current + 1;
        setValue(db, key, String(next));
        return next;
      })
      .immediate();
  } finally {
    db.close();
  }
}
