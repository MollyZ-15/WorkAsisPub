import { openDb } from "../stats/db";
import { countEvents } from "../stats/events";
import { parseFrontmatter } from "../vault/frontmatter";
import { VaultStore } from "../vault/store";
import { goalPeriod, listGoals, type Goal } from "./goals";
import { parseMetricSource } from "./metric-source";
import { readTaskbook } from "../taskbook/store";
import { directOutcomeProgress } from "../taskbook/tree";
import { tryAppDbPath } from "../env";
import { listEventPlanIds } from "../caldav/mapping";
import { quantityHistory, effectiveQuantityRecords } from "../quantities/history";
import { taskContributions } from "../taskbook/contributions";
import type { Domain } from "../mode";
import { readDailyFrontmatter, type DailyFrontmatterSnapshot } from "../vault/daily-snapshot";

/**
 * 目标进度：metric 只声明来源，进度实时计算，不落重复数据。
 *
 * - `habit:<习惯名>` / `quantity:<名称>`：查 SQLite 索引（habit_checks /
 *   quantities 表，由 rebuildIndex 从 vault 重建），按目标周期过滤，
 *   且不计入 today 之后；
 * - `library`：扫 Personal/Library/*.md，status=done 计入；有 finished
 *   日期时要求在周期内，无 finished 的视为周期内（无法定位时间）；
 * - `plans`: equal eligible taskbook leaves, shared with branch progress.
 * - `manual`：frontmatter progress 百分比。
 */

export interface GoalProgress {
  /** 0..1，可超过 1（超额完成），封顶展示是 UI 的事 */
  value: number;
  current: number;
  /** manual 固定 100；plans 为有效条目数（分子+分母） */
  target: number;
  /** 未接入来源时的说明 */
  note?: string;
}

const MD_RE = /\.md$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function ratio(current: number, target: number | undefined): GoalProgress {
  const t = typeof target === "number" && target > 0 ? target : 0;
  return { value: t > 0 ? current / t : 0, current, target: t };
}

/** habit/quantity 多 term 求和 / event 按个数计：从 SQLite 索引按周期聚合。 */
function progressFromIndex(
  dbPath: string,
  metric: { source: string; target?: number },
  start: string,
  end: string,
  goalId: string
): GoalProgress {
  const parsed = parseMetricSource(metric.source);
  if (parsed.kind === "event") {
    const n = countEvents(dbPath, parsed.terms.map((t) => t.name), start, end, goalId);
    return ratio(n, metric.target);
  }
  const names =
    parsed.kind === "habit" || parsed.kind === "quantity"
      ? parsed.terms.map((t) => t.name)
      : [];
  if (names.length === 0) return ratio(0, metric.target);
  const placeholders = names.map(() => "?").join(", ");
  const db = openDb(dbPath);
  try {
    if (parsed.kind === "habit") {
      const row = db
        .prepare(
          `SELECT COUNT(*) AS n FROM habit_checks WHERE habit IN (${placeholders}) AND done = 1 AND date >= ? AND date <= ?`
        )
        .get(...names, start, end) as { n: number };
      return ratio(row.n, metric.target);
    }
    const row = db
      .prepare(
        `SELECT COALESCE(SUM(value), 0) AS s FROM quantities WHERE name IN (${placeholders}) AND date >= ? AND date <= ?`
      )
      .get(...names, start, end) as { s: number };
    return ratio(row.s, metric.target);
  } finally {
    db.close();
  }
}

/** library：扫 Personal/Library/，status=done 且 finished（如有）落在周期内。 */
async function progressFromLibrary(
  store: VaultStore,
  target: number | undefined,
  start: string,
  end: string
): Promise<GoalProgress> {
  let count = 0;
  for (const file of await store.listDir("Personal/Library")) {
    if (!MD_RE.test(file)) continue;
    let data: Record<string, unknown>;
    try {
      data = parseFrontmatter(await store.readFile(`Personal/Library/${file}`)).data;
    } catch {
      continue; // 单篇损坏不阻塞
    }
    if (data.status !== "done") continue;
    const finished = data.finished;
    if (typeof finished === "string" && DATE_RE.test(finished)) {
      if (finished < start || finished > end) continue;
    }
    count++;
  }
  return ratio(count, target);
}

/**
 * 计算单个目标的实时进度。today（YYYY-MM-DD）用于截断周期：
 * habit/quantity 不计入未来日期。
 */
export async function goalProgress(
  store: VaultStore,
  dbPath: string,
  goal: Goal,
  today: string,
  domain: Domain = "life",
  daily?: DailyFrontmatterSnapshot,
): Promise<GoalProgress> {
  const metric = goal.metric;
  if (goal.libraryProgressBinding) {
    const { readLibraryProgress } = await import("../library/progress");
    const state = await readLibraryProgress(store), b = state.binding, period = goalPeriod(goal);
    if (!b || b.goalRel !== goal.rel || b.goalId !== goal.taskbookGoalId || b.goalId !== goal.libraryProgressBinding || b.start !== period.start || b.end !== period.end || metric?.source !== "library") throw new Error("Managed Library ownership unavailable; existing records retained");
    return ratio(state.records.filter(r => r.effective && r.date >= b.start && r.date <= b.end && r.date <= today).length, metric.target);
  }
  if (!metric) return { value: 0, current: 0, target: 0 };
  const source = parseMetricSource(metric.source);

  if (source.kind === "manual") {
    const pct = Math.min(Math.max(goal.progress ?? 0, 0), 100);
    return { value: pct / 100, current: pct, target: 100 };
  }
  if (source.kind === "plans") {
    const { document } = await readTaskbook(store, domain);
    const appDb = tryAppDbPath();
    return directOutcomeProgress(document.plans, { rel: goal.rel, id: goal.taskbookGoalId }, new Set(appDb && domain === "life" ? listEventPlanIds(appDb) : []));
  }

  const { start, end } = goalPeriod(goal);
  if (source.kind === "quantity") {
    let current = 0;
    for (const term of source.terms) {
      const history = await quantityHistory(store, term.name, daily);
      current += effectiveQuantityRecords(history.filter(r => r.source !== "task"), start, end, today).reduce((sum, r) => sum + r.value, 0);
    }
    // Task facts follow their actual completion, not the goal's planning window.
    current += (await taskContributions(store, domain)).filter(t => t.goal.rel === goal.rel && t.goal.id === goal.taskbookGoalId && t.source === metric.source).reduce((sum, t) => sum + t.value, 0);
    return ratio(current, metric.target);
  }
  if (source.kind === "library") {
    return progressFromLibrary(store, metric.target, start, end);
  }
  if (source.kind === "habit" || source.kind === "event") {
    const effEnd = end < today ? end : today;
    const progress = start > effEnd ? ratio(0, metric.target) : progressFromIndex(dbPath, metric, start, effEnd, goal.taskbookGoalId ?? "");
    if (source.kind === "event") {
      const tasks = (await taskContributions(store, domain)).filter(t => t.goal.rel === goal.rel && t.goal.id === goal.taskbookGoalId && t.source === metric.source);
      return ratio(progress.current + tasks.length, metric.target);
    }
    return progress;
  }
  // 其他未接入来源：容忍解析，进度 0
  return {
    value: 0,
    current: 0,
    target: metric.target ?? 0,
    note: "进度来源尚未接入，请在目标设置中选择可用来源",
  };
}

export interface GoalWithProgress {
  goal: Goal;
  progress: GoalProgress;
}

export async function progressForGoals(
  store: VaultStore,
  dbPath: string,
  goals: readonly Goal[],
  today: string,
  domain: Domain,
): Promise<GoalWithProgress[]> {
  const daily = goals.some(goal => parseMetricSource(goal.metric?.source ?? "").kind === "quantity")
    ? await readDailyFrontmatter(store) : undefined;
  return Promise.all(goals.map(async goal => ({
    goal,
    progress: await goalProgress(store, dbPath, goal, today, domain, daily),
  })));
}

/** 列出全部目标并附上实时进度；跳过损坏文件（与 listGoals 同口径）。 */
export async function listGoalsWithProgress(
  store: VaultStore,
  dbPath: string,
  today: string,
  domain: Domain = "life",
): Promise<GoalWithProgress[]> {
  const { goals } = await listGoals(store, domain);
  return progressForGoals(store, dbPath, goals, today, domain);
}
