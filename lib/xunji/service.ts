import dayjs from "dayjs";
import { VaultStore } from "@/lib/vault/store";
import { resolveNumber, resolveString } from "@/lib/settings/credentials";
import { fetchTrainDay, XunjiError } from "./client";
import { segmentFor, summarizeTrains } from "./summary";
import { applyXunjiDay, readXunjiState, saveXunjiState } from "./store";

/**
 * 训记同步编排(spec 2026-09-24):每次拉「今天 + 前 2 天」共 3 天
 * (训练可能补录/修改,重拉覆盖),按天幂等写入。定时器每分钟 tick,
 * 到点(nextAttemptAt)才真正同步,默认间隔 30 分钟(intervalMinutes
 * / XUNJI_SYNC_INTERVAL_MINUTES 可配);手动同步 force 忽略到点限制。
 * 未配置 key → unconfigured;未绑定习惯 → pending(不拉取)。
 */

export interface XunjiSyncResult {
  state: "ok" | "error" | "unconfigured" | "skipped" | "pending";
  message: string;
}

const REFRESH_DAYS = 3;
const DAY_GAP_MS = 800;

export function xunjiIntervalMinutes(appDb: string): number {
  return resolveNumber(appDb, "xunji", "intervalMinutes", "XUNJI_SYNC_INTERVAL_MINUTES", 30);
}

export async function syncXunji(opts: {
  appDb: string;
  store: VaultStore;
  index: string;
  force?: boolean;
  fetchImpl?: typeof fetch;
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
}): Promise<XunjiSyncResult> {
  const { appDb, store, index } = opts;
  const now = opts.now ?? (() => new Date());
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)));

  const key = resolveString(appDb, "xunji", "apiKey", "XUNJI_API_KEY");
  if (key === "") return { state: "unconfigured", message: "未配置训记 API Key" };
  const habit = resolveString(appDb, "xunji", "habitId", "XUNJI_HABIT_ID");
  if (habit === "") return { state: "pending", message: "未绑定关联习惯" };

  const state = readXunjiState(appDb);
  const at = now();
  if (!opts.force && state.nextAttemptAt && new Date(state.nextAttemptAt).getTime() > at.getTime()) {
    return { state: "skipped", message: "未到同步时间" };
  }
  const next = new Date(at.getTime() + xunjiIntervalMinutes(appDb) * 60_000).toISOString();

  const dates: string[] = [];
  for (let i = REFRESH_DAYS - 1; i >= 0; i--) dates.push(dayjs(at).subtract(i, "day").format("YYYY-MM-DD"));

  try {
    let anyChecked = false;
    for (const [i, date] of dates.entries()) {
      if (i > 0) await sleep(DAY_GAP_MS);
      const trains = await fetchTrainDay(date, key, opts.fetchImpl ?? fetch);
      const day = summarizeTrains(trains);
      const result = await applyXunjiDay({ store, index, appDb, date, habit, segment: day === null ? "" : segmentFor(day), now: at });
      if (date === dates[dates.length - 1] && result.checkedIn) anyChecked = true;
    }
    const fresh = readXunjiState(appDb);
    saveXunjiState(appDb, {
      ...fresh,
      lastSyncAt: at.toISOString(),
      lastResult: anyChecked ? "checked_in" : "no_training",
      nextAttemptAt: next,
    });
    return { state: "ok", message: anyChecked ? "已同步,今日已打卡" : "已同步,今日无训练" };
  } catch (error) {
    const fresh = readXunjiState(appDb);
    saveXunjiState(appDb, {
      ...fresh,
      lastSyncAt: at.toISOString(),
      lastError: error instanceof Error ? error.message : String(error),
      ...(error instanceof XunjiError && error.code === "unauthorized" ? { authExpired: true } : {}),
      nextAttemptAt: next,
    });
    return { state: "error", message: error instanceof Error ? error.message : String(error) };
  }
}
