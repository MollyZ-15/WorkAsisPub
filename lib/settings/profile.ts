import { mkdirSync } from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";

/**
 * 应用级偏好(首页称呼等),落 app.db 的 app_settings 表。
 * 与 integration_credentials 同库但语义不同:这不是外部数据源凭据。
 * 解析顺序统一为 DB > process.env > 缺省——界面上写入立即生效。
 */

export function openSettingsDb(dbPath: string): Database.Database {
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

export function getProfileValue(dbPath: string, key: string): string | null {
  const db = openSettingsDb(dbPath);
  try {
    const row = db
      .prepare("SELECT value FROM app_settings WHERE key = ?")
      .get(key) as { value: string } | undefined;
    return row === undefined ? null : row.value;
  } finally {
    db.close();
  }
}

/** 传空字符串等同删除(回落 env)。 */
export function setProfileValue(
  dbPath: string,
  key: string,
  value: string,
): void {
  const db = openSettingsDb(dbPath);
  try {
    if (value === "") {
      db.prepare("DELETE FROM app_settings WHERE key = ?").run(key);
    } else {
      db.prepare(
        "INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, ?)",
      ).run(key, value);
    }
  } finally {
    db.close();
  }
}

/** 首页问候语称呼:DB(非空)> USER_NAME env > null。 */
export function resolveDisplayName(dbPath: string | null): string | null {
  if (dbPath !== null) {
    const fromDb = getProfileValue(dbPath, "displayName")?.trim();
    if (fromDb) return fromDb;
  }
  const fromEnv = process.env.USER_NAME?.trim();
  return fromEnv ? fromEnv : null;
}

/** vault(markdown 仓库)位置:DB(非空)> VAULT_PATH env > "./vault"。 */
export function resolveVaultPath(dbPath: string | null): string {
  if (dbPath !== null) {
    const fromDb = getProfileValue(dbPath, "vaultPath")?.trim();
    if (fromDb) return fromDb;
  }
  const fromEnv = process.env.VAULT_PATH?.trim();
  return fromEnv ? fromEnv : "./vault";
}
