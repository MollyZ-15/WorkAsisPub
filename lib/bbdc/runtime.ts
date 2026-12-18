import Database from "better-sqlite3";
import { existsSync } from "node:fs";
import { appDbPath, dbPath } from "../env";
import { BbdcService } from "./service";

export function bbdcVault(db = appDbPath()): string {
  if (existsSync(db)) {
    const connection = new Database(db, { readonly: true, fileMustExist: true });
    try {
      if (connection.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='app_settings'").get()) {
        const row = connection.prepare("SELECT value FROM app_settings WHERE key='vaultPath'").get() as { value: string } | undefined;
        if (row?.value.trim()) return row.value.trim();
      }
    } finally { connection.close(); }
  }
  return process.env.VAULT_PATH?.trim() || "./vault";
}
export function bbdcService() {
  return new BbdcService(appDbPath(), bbdcVault(), dbPath(), fetch, () => new Date(), bbdcVault);
}
