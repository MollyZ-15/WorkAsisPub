import { mkdirSync } from "node:fs";
import path from "node:path";
import dayjs from "dayjs";
import Database from "better-sqlite3";
import { VaultStore } from "@/lib/vault/store";
import { DailyNotes } from "@/lib/vault/daily";
import { habitsView } from "@/lib/habits/view";
import { getGateway, type AgentGateway } from "@/lib/agent/gateway";
import { loadPromptTemplate, renderPrompt } from "./prompts";
import { appendMessage } from "./store";

/**
 * 应用内提醒(spec §2 决策8):每天 REMINDER_OPENER_TIME(默认 19:00)后
 * 首次访问时,AI 按当天数据生成一段开场白,存为会话未读消息——聊天入口
 * 悬浮按钮随之出现红点。REMINDER_AUTO=off 关闭。
 *
 * AI 不打扰:当天没有任何数据(无打卡、无小记)时不生成——不质问不催;
 * 有数据时 prompt 要求只挑一件最有价值的说。
 */

function openMetaDb(dbPath: string): Database.Database {
  if (dbPath !== ":memory:") {
    mkdirSync(path.dirname(path.resolve(dbPath)), { recursive: true });
  }
  const db = new Database(dbPath);
  db.pragma("journal_mode = WAL");
  db.exec(`
    CREATE TABLE IF NOT EXISTS reminder_meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
  `);
  return db;
}

function getMeta(dbPath: string, key: string): string | null {
  const db = openMetaDb(dbPath);
  try {
    const row = db
      .prepare("SELECT value FROM reminder_meta WHERE key = ?")
      .get(key) as { value: string } | undefined;
    return row?.value ?? null;
  } finally {
    db.close();
  }
}

function setMeta(dbPath: string, key: string, value: string): void {
  const db = openMetaDb(dbPath);
  try {
    db.prepare(
      `INSERT INTO reminder_meta (key, value) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`
    ).run(key, value);
  } finally {
    db.close();
  }
}

/** 到点且当天未生成过 → true。 */
export function openerDue(
  appDb: string,
  today: string,
  now: Date = new Date()
): boolean {
  if (process.env.REMINDER_AUTO === "off") return false;
  const time = process.env.REMINDER_OPENER_TIME ?? "19:00";
  if (dayjs(now).isBefore(dayjs(`${today}T${time}:00`))) return false;
  return getMeta(appDb, "last_opener_date") !== today;
}

export interface DaySummary {
  habitsDone: string[];
  habitsTodo: string[];
  hasNotes: boolean;
}

export async function daySummary(
  store: VaultStore,
  indexDb: string,
  today: string
): Promise<DaySummary> {
  const [habits, day] = await Promise.all([
    habitsView(store, indexDb, today),
    new DailyNotes(store).readDay(today),
  ]);
  return {
    habitsDone: habits.filter((h) => h.doneToday).map((h) => h.name),
    habitsTodo: habits.filter((h) => !h.doneToday).map((h) => h.name),
    hasNotes: day.notes.trim() !== "",
  };
}

/** 数据少的当天不生成(无任何打卡与小记)。 */
export function hasAnyData(s: DaySummary): boolean {
  return s.habitsDone.length > 0 || s.hasNotes;
}

/**
 * 到点生成当天开场白并存为未读;返回是否生成了消息。
 * AI 后端故障记为已跑(明天再试),不阻塞页面。
 */
export async function maybeDailyOpener(
  store: VaultStore,
  indexDb: string,
  appDb: string,
  today: string,
  now: Date = new Date(),
  gateway: AgentGateway = getGateway()
): Promise<boolean> {
  if (!openerDue(appDb, today, now)) return false;
  setMeta(appDb, "last_opener_date", today);

  const summary = await daySummary(store, indexDb, today);
  if (!hasAnyData(summary)) return false;

  let text = "";
  try {
    const template = await loadPromptTemplate(store, "chat-opener");
    for await (const chunk of gateway.chat(
      "opener",
      renderPrompt(template, {
        habitsDone: summary.habitsDone.join("、") || "无",
        habitsTodo: summary.habitsTodo.join("、") || "无",
        notesState: summary.hasNotes ? "写了小记" : "还没写小记",
      })
    )) {
      text += chunk;
    }
  } catch {
    return false;
  }
  text = text.trim();
  if (text === "") return false;
  appendMessage(appDb, "default", "assistant", text);
  return true;
}
