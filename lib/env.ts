import path from "node:path";
import { resolveVaultPath } from "./settings/profile";

/** vault(markdown)位置:设置中心可改(app.db 覆盖),回落 VAULT_PATH env。 */
export function vaultPath(): string {
  return resolveVaultPath(tryAppDbPath());
}

export function dbPath(): string {
  return process.env.DATABASE_PATH ?? "./data/index.db";
}

/**
 * 应用数据库（对话记录等应用数据，不落 vault，也不进可重建的统计索引库）。
 * 缺省放在 DATABASE_PATH 同目录的 app.db。
 */
export function appDbPath(): string {
  return process.env.APP_DB_PATH ?? path.join(path.dirname(dbPath()), "app.db");
}

/** 容忍 DATABASE_PATH 未配置的场景(如纯 env 的容错读取),返回 null。 */
export function tryAppDbPath(): string | null {
  try {
    return appDbPath();
  } catch {
    return null;
  }
}
