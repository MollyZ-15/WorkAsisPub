#!/usr/bin/env node
/**
 * 旧对话一次性导入脚本(锁定决策 7)。
 *
 * 旧版自定义聊天 UI 的应用侧历史存在 app.db 的 chat_sessions/chat_messages。
 * 当前实例没有旧数据(用户确认),本脚本为 no-op:只扫描并报告,
 * 不做任何写入。原生 dsh 会话自此成为唯一对话历史。
 *
 * 用法:node scripts/import-legacy-chat.mjs [app.db 路径]
 */
import Database from "better-sqlite3";
import path from "node:path";

const dbPath =
  process.argv[2] ??
  process.env.APP_DB_PATH ??
  path.join(path.dirname(process.env.DATABASE_PATH ?? "data/workasis.db"), "app.db");

const db = new Database(dbPath, { readonly: true });
const tables = new Set(
  db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((r) => r.name),
);

let sessions = 0;
let messages = 0;
if (tables.has("chat_sessions")) {
  sessions = db.prepare("SELECT COUNT(*) AS n FROM chat_sessions").get().n;
}
if (tables.has("chat_messages")) {
  messages = db.prepare("SELECT COUNT(*) AS n FROM chat_messages").get().n;
}

console.log(`[import-legacy-chat] 扫描 ${dbPath}`);
console.log(`[import-legacy-chat] 旧会话 ${sessions} 条,旧消息 ${messages} 条`);
if (sessions === 0 && messages === 0) {
  console.log("[import-legacy-chat] 无旧数据,no-op 完成(未做任何写入)。");
} else {
  console.log("[import-legacy-chat] 发现旧数据:按计划本脚本不迁移(决策 7 定为 no-op),请人工确认后再处理。");
  process.exitCode = 2;
}
