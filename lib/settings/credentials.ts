import { mkdirSync } from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";

/**
 * 外部数据源凭据存储(spec issue #30):每源一行 JSON,落 app.db。
 * 解析顺序统一为 DB > process.env > 缺省——界面上写入立即生效,
 * env 保留为纯 env 部署(Docker)的兜底。
 */

export const SOURCES = [
  "weread",
  "xunji",
  "bbdc",
  "calendar",
] as const;
export type IntegrationSource = (typeof SOURCES)[number];
type CredentialSource = IntegrationSource | "weread-api-key";

function openCredentialsDb(dbPath: string): Database.Database {
  if (dbPath !== ":memory:") {
    mkdirSync(path.dirname(path.resolve(dbPath)), { recursive: true });
  }
  const db = new Database(dbPath);
  db.pragma("journal_mode = WAL");
  db.exec(`
    CREATE TABLE IF NOT EXISTS integration_credentials (
      source TEXT PRIMARY KEY,
      data TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);
  return db;
}

/** 传入 null 表示「无 DB 可用」,一律视为未配置(纯 env 兜底)。 */
export function getCredential<T extends Record<string, unknown>>(
  dbPath: string | null,
  source: CredentialSource
): T | null {
  if (dbPath === null) return null;
  const db = openCredentialsDb(dbPath);
  try {
    const row = db
      .prepare("SELECT data FROM integration_credentials WHERE source = ?")
      .get(source) as { data: string } | undefined;
    if (row === undefined) return null;
    try {
      const parsed: unknown = JSON.parse(row.data);
      return typeof parsed === "object" && parsed !== null ? (parsed as T) : null;
    } catch {
      return null;
    }
  } finally {
    db.close();
  }
}

export function setCredential(
  dbPath: string,
  source: CredentialSource,
  data: Record<string, unknown>
): void {
  const db = openCredentialsDb(dbPath);
  try {
    db.prepare(
      `INSERT OR REPLACE INTO integration_credentials (source, data, updated_at)
       VALUES (?, ?, ?)`
    ).run(source, JSON.stringify(data), new Date().toISOString());
  } finally {
    db.close();
  }
}

export function clearCredential(
  dbPath: string,
  source: CredentialSource
): void {
  const db = openCredentialsDb(dbPath);
  try {
    db.prepare("DELETE FROM integration_credentials WHERE source = ?").run(source);
  } finally {
    db.close();
  }
}

/** DB(非空字符串)> env > fallback。 */
export function resolveString(
  dbPath: string | null,
  source: IntegrationSource,
  key: string,
  envName: string,
  fallback = ""
): string {
  const fromDb = getCredential(dbPath, source)?.[key];
  if (typeof fromDb === "string" && fromDb.trim() !== "") return fromDb;
  const fromEnv = process.env[envName];
  if (fromEnv !== undefined && fromEnv.trim() !== "") return fromEnv;
  return fallback;
}

/** DB(数字)> env(数字)> fallback。 */
export function resolveNumber(
  dbPath: string | null,
  source: IntegrationSource,
  key: string,
  envName: string,
  fallback: number
): number {
  const fromDb = getCredential(dbPath, source)?.[key];
  if (typeof fromDb === "number" && Number.isFinite(fromDb)) return fromDb;
  const fromEnv = Number(process.env[envName]);
  if (process.env[envName] !== undefined && Number.isFinite(fromEnv)) return fromEnv;
  return fallback;
}

/** 是否已配置(DB 或 env 任一非空)。 */
export function isConfigured(
  dbPath: string | null,
  source: IntegrationSource,
  key: string,
  envName: string
): boolean {
  return resolveString(dbPath, source, key, envName) !== "";
}

/** 密钥脱敏:保留前 3 后 2,其余打码;过短只显示「已配置」。 */
export function maskSecret(value: string): string {
  if (value.length <= 6) return "已配置";
  return `${value.slice(0, 3)}…${value.slice(-2)}`;
}
