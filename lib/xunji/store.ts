import Database from "better-sqlite3";
import { existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import { VaultStore } from "@/lib/vault/store";
import { dailyRel } from "@/lib/vault/daily";
import { applyFact } from "@/lib/vault/intake";
import { parseFrontmatter } from "@/lib/vault/frontmatter";
import { readDailyFacts, readDailySources } from "../vault/daily-schema";

/**
 * 训记同步的状态化写入(spec 2026-09-24,照 health-store 模式):
 * xunji_state 单例表(app DB)记录同步状态与按日概要段;拉取式重放——
 * 每次同步对最近几天整体重算概要段,用 DB 存的上一次段精确替换,
 * 手写备注保留;重拉为空时摘除概要段,纯 xunji 来源(无手动、无手写
 * 文本)的当天记录整体移除,有手动来源/手写文本则保留记录。
 */

export interface XunjiState {
  lastSyncAt?: string;
  lastResult?: "checked_in" | "no_training";
  lastError?: string;
  /** 401/403 后置真,卡片显示凭据过期 */
  authExpired?: boolean;
  /** 下次自动同步时间(ISO);手动同步不受限 */
  nextAttemptAt?: string;
  notes?: Record<string, { segment: string }>;
}

const MAX_DAYS = 14;

export function readXunjiState(appDb: string): XunjiState {
  if (!existsSync(appDb)) return {};
  const db = new Database(appDb, { readonly: true, fileMustExist: true });
  try {
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='xunji_state'").get()) return {};
    const row = db.prepare("SELECT data FROM xunji_state WHERE id=1").get() as { data: string } | undefined;
    if (!row) return {};
    try {
      const parsed: unknown = JSON.parse(row.data);
      return typeof parsed === "object" && parsed !== null ? (parsed as XunjiState) : {};
    } catch {
      return {};
    }
  } finally {
    db.close();
  }
}

export function saveXunjiState(appDb: string, state: XunjiState): void {
  mkdirSync(path.dirname(path.resolve(appDb)), { recursive: true });
  const db = new Database(appDb);
  try {
    db.pragma("journal_mode = WAL");
    db.exec("CREATE TABLE IF NOT EXISTS xunji_state (id INTEGER PRIMARY KEY CHECK(id=1), data TEXT NOT NULL)");
    db.prepare("INSERT OR REPLACE INTO xunji_state VALUES (1, ?)").run(JSON.stringify(state));
  } finally {
    db.close();
  }
}

/**
 * 用 DB 存的上一次概要段精确摘除旧段,拼上新段,手写部分不动
 * (分隔符规范化:按 ";" 切分去空后重拼)。
 */
export function replaceSegment(note: string, prevSegment: string, nextSegment: string): string {
  const base = prevSegment !== "" ? note.replace(prevSegment, "") : note;
  const parts = base.split(";").map(s => s.trim()).filter(s => s !== "");
  if (nextSegment !== "") parts.push(nextSegment);
  return parts.join(";");
}

/** 读当日该习惯的已有备注与打卡来源(无日记则空)。 */
async function existingHabitFacts(
  store: VaultStore,
  date: string,
  habit: string
): Promise<{ note: string; manual: boolean }> {
  const raw = await store.readFile(dailyRel(date));
  if (raw.trim() === "") return { note: "", manual: false };
  const { data } = parseFrontmatter(raw);
  return {
    note: readDailyFacts(data).habit_notes[habit] ?? "",
    manual: readDailySources(data, habit).manual === true,
  };
}

/**
 * 应用一天的同步结果:segment 非空即打卡。segment 为空且曾有概要段时
 * 摘除;纯 xunji 来源且无手写文本的当天记录整体移除(remove 事实);
 * 有手动来源则保留打卡,有手写文本则保留记录与文本、仅摘除概要段。
 * 写 vault 失败记 lastError 后抛出。
 */
export async function applyXunjiDay(opts: {
  store: VaultStore;
  index: string;
  appDb: string;
  date: string;
  habit: string;
  segment: string;
  now?: Date;
}): Promise<{ checkedIn: boolean; note: string | null }> {
  const { store, index, appDb, date, habit, segment } = opts;
  const state = readXunjiState(appDb);
  const prevSegment = state.notes?.[date]?.segment ?? "";
  const checkedIn = segment !== "";

  const notes = { ...state.notes, [date]: { segment } };
  const keys = Object.keys(notes).sort();
  while (keys.length > MAX_DAYS) delete notes[keys.shift()!];
  state.notes = notes;
  state.lastSyncAt = (opts.now ?? new Date()).toISOString();

  try {
    let note: string | null = null;
    if (checkedIn || prevSegment !== "") {
      const existing = await existingHabitFacts(store, date, habit);
      const stripped = replaceSegment(existing.note, prevSegment, "");
      if (!checkedIn && !existing.manual && stripped === "") {
        // 纯 xunji 来源且无手写文本:整体移除当天记录,不留 done=false 残留
        await applyFact(store, index, { kind: "habit", id: habit, date, remove: true, source: "xunji" });
      } else {
        note = replaceSegment(existing.note, prevSegment, segment);
        const done = checkedIn ? true : existing.manual;
        await applyFact(store, index, { kind: "habit", id: habit, date, done, note, source: "xunji" });
      }
    }
    state.lastResult = checkedIn ? "checked_in" : "no_training";
    delete state.lastError;
    saveXunjiState(appDb, state);
    return { checkedIn, note };
  } catch (error) {
    state.lastError = error instanceof Error ? error.message : String(error);
    saveXunjiState(appDb, state);
    throw error;
  }
}
