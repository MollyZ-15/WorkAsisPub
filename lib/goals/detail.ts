import dayjs from "dayjs";
import { openDb } from "../stats/db";
import { parseFrontmatter } from "../vault/frontmatter";
import { VaultStore } from "../vault/store";
import { goalPeriod, type Goal } from "./goals";
import { goalProgress, type GoalProgress } from "./progress";
import { timeRatio } from "./pace";
import { readTaskbook } from "../taskbook/store";
import type { Domain } from "../mode";
import { parseMetricSource } from "./metric-source";
import { effectiveQuantityRecords, quantityHistory } from "../quantities/history";
import { taskContributions } from "../taskbook/contributions";

/**
 * 目标详情:实时进度 + 时间进度对比 + 按月达成网格(次数型)+
 * 贡献记录(哪些天打卡计入/读完哪几本书)+ 关联计划条目。
 * 全部实时计算,不落盘。
 */

export interface ContributionBlock {
  /** 单个来源串（多 term 目标的贡献区按 term 分块），library 为 "library" */
  source: string;
  kind: "habit" | "quantity" | "event" | "library";
  items: Array<{ date: string; text: string }>;
}

export interface GoalDetail {
  goal: Goal;
  progress: GoalProgress;
  /** 时间进度对比:elapsed 为周期已过比例, delta = 进度 - 时间(正=超前) */
  time: { elapsed: number; delta: number; label: "超前" | "落后" | "持平" };
  /** 次数型(habit/quantity/event/library)按月达成网格(多源为合计);其他来源为空 */
  monthly: Array<{ month: string; count: number }>;
  /** 贡献记录按来源分块(新→旧):打卡日期+备注 / 数量记录 / 事件 / 读完的书 */
  contributions: ContributionBlock[];
  /** 关联计划条目(taskbook 中关联该目标的计划) */
  planItems: Array<{ rel: string; state: string; content: string }>;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function timeCompare(
  goal: Goal,
  value: number,
  today: string
): GoalDetail["time"] {
  const elapsed = timeRatio(goalPeriod(goal), today);
  const delta = Math.min(value, 1) - elapsed;
  const label = Math.abs(delta) < 0.01 ? "持平" : delta > 0 ? "超前" : "落后";
  return { elapsed, delta, label };
}

/** 周期内的月份列表(YYYY-MM 升序)。 */
export function periodMonths(start: string, end: string): string[] {
  const out: string[] = [];
  let cursor = dayjs(start).startOf("month");
  const last = dayjs(end).startOf("month");
  while (!cursor.isAfter(last)) {
    out.push(cursor.format("YYYY-MM"));
    cursor = cursor.add(1, "month");
  }
  return out;
}

/** 按月计数:habit/quantity 走 SQLite 索引;library 按 finished 月份分组。 */
function monthlyCounts(
  store: VaultStore,
  dbPath: string,
  goal: Goal,
  months: string[],
  today: string
): Promise<Array<{ month: string; count: number }>> {
  const metric = goal.metric!;
  const source = parseMetricSource(metric.source);
  const { start, end } = goalPeriod(goal);
  const effEnd = end < today ? end : today;
  const zero = months.map((month) => ({ month, count: 0 }));

  if (source.kind === "habit" || source.kind === "quantity" || source.kind === "event") {
    if (start > effEnd) return Promise.resolve(zero);
    const names = source.terms.map((t) => t.name);
    const placeholders = names.map(() => "?").join(", ");
    const db = openDb(dbPath);
    try {
      const rows =
        source.kind === "habit"
          ? (db
              .prepare(
                `SELECT substr(date,1,7) AS m, COUNT(*) AS n FROM habit_checks WHERE habit IN (${placeholders}) AND done = 1 AND date >= ? AND date <= ? GROUP BY m`
              )
              .all(...names, start, effEnd) as Array<{ m: string; n: number }>)
          : source.kind === "quantity"
            ? (db
                .prepare(
                  `SELECT substr(date,1,7) AS m, SUM(value) AS n FROM quantities WHERE name IN (${placeholders}) AND date >= ? AND date <= ? GROUP BY m`
                )
                .all(...names, start, effEnd) as Array<{ m: string; n: number }>)
            : (db
                .prepare(
                  `SELECT substr(start,1,7) AS m, COUNT(*) AS n FROM events WHERE type IN (${placeholders}) AND start >= ? AND start <= ? AND (goalId IS NULL OR goalId = ?) GROUP BY m`
                )
                .all(...names, start, effEnd, goal.taskbookGoalId ?? "") as Array<{ m: string; n: number }>);
      const byMonth = new Map(rows.map((r) => [r.m, r.n]));
      return Promise.resolve(
        months.map((month) => ({ month, count: byMonth.get(month) ?? 0 }))
      );
    } finally {
      db.close();
    }
  }

  // library:按 finished 月份
  return (async () => {
    const byMonth = new Map<string, number>();
    for (const file of await store.listDir("Personal/Library")) {
      if (!file.endsWith(".md")) continue;
      let data: Record<string, unknown>;
      try {
        data = parseFrontmatter(await store.readFile(`Personal/Library/${file}`)).data;
      } catch {
        continue;
      }
      if (data.status !== "done") continue;
      const finished = data.finished;
      const m =
        typeof finished === "string" && DATE_RE.test(finished)
          ? finished.slice(0, 7)
          : undefined;
      // 无 finished 的书无法定位月份,只计入总进度不进网格
      if (m !== undefined && typeof finished === "string" && finished >= start && finished <= end) byMonth.set(m, (byMonth.get(m) ?? 0) + 1);
    }
    return months.map((month) => ({ month, count: byMonth.get(month) ?? 0 }));
  })();
}

/** 单 term 贡献块:habit/quantity/event,块内新→旧。 */
function termBlock(
  db: ReturnType<typeof openDb>,
  term: { kind: "habit" | "quantity" | "event"; name: string },
  start: string,
  effEnd: string,
  goalId: string
): ContributionBlock {
  const blockSource = `${term.kind}:${term.name}`;
  if (term.kind === "habit") {
    const rows = db
      .prepare(
        "SELECT date, note FROM habit_checks WHERE habit = ? AND done = 1 AND date >= ? AND date <= ? ORDER BY date DESC"
      )
      .all(term.name, start, effEnd) as Array<{ date: string; note: string | null }>;
    return {
      source: blockSource,
      kind: "habit",
      items: rows.map((r) => ({ date: r.date, text: r.note ?? "打卡" })),
    };
  }
  if (term.kind === "quantity") {
    const rows = db
      .prepare(
        "SELECT date, value FROM quantities WHERE name = ? AND date >= ? AND date <= ? ORDER BY date DESC"
      )
      .all(term.name, start, effEnd) as Array<{ date: string; value: number }>;
    return {
      source: blockSource,
      kind: "quantity",
      items: rows.map((r) => ({ date: r.date, text: `+${r.value}` })),
    };
  }
  const rows = db
    .prepare(
      "SELECT title, start, end, people FROM events WHERE type = ? AND start >= ? AND start <= ? AND (goalId IS NULL OR goalId = ?) ORDER BY start DESC"
    )
    .all(term.name, start, effEnd, goalId) as Array<{
    title: string;
    start: string;
    end: string | null;
    people: string | null;
  }>;
  return {
    source: blockSource,
    kind: "event",
    items: rows.map((r) => {
      let text = r.title;
      if (r.end !== null && r.end !== r.start) text += ` · ${r.start}~${r.end}`;
      const people: unknown = r.people === null ? null : JSON.parse(r.people);
      if (Array.isArray(people) && people.length > 0) {
        text += ` · ${people.filter((p): p is string => typeof p === "string").join("、")}`;
      }
      return { date: r.start, text };
    }),
  };
}

/** 贡献记录:主指标块优先,sources 声明的块跟在后面(与主指标同名块去重);块内新→旧。 */
async function contributions(
  store: VaultStore,
  dbPath: string,
  goal: Goal,
  today: string,
  tasks: Awaited<ReturnType<typeof taskContributions>>,
): Promise<ContributionBlock[]> {
  const metric = goal.metric;
  if (!metric) return [];
  const source = parseMetricSource(metric.source);
  const { start, end } = goalPeriod(goal);
  const effEnd = end < today ? end : today;

  if (source.kind === "habit" || source.kind === "quantity" || source.kind === "event") {
    if (start > effEnd && !tasks.length) return [];
    const db = openDb(dbPath);
    try {
      const seen = new Set(source.terms.map((t) => `${t.kind}:${t.name}`));
      const blocks = source.terms.map((term) => termBlock(db, term, start, effEnd, goal.taskbookGoalId ?? ""));
      if (source.kind === "event") {
        if (blocks[0]) {
          blocks[0].items.push(...tasks.map(t => ({ date: t.date, text: t.note })));
          blocks[0].items.sort((a, b) => b.date.localeCompare(a.date));
        }
      }
      for (const raw of goal.sources ?? []) {
        const parsed = parseMetricSource(raw);
        if (parsed.kind !== "habit" && parsed.kind !== "quantity" && parsed.kind !== "event")
          continue;
        for (const term of parsed.terms) {
          const key = `${term.kind}:${term.name}`;
          if (seen.has(key)) continue;
          seen.add(key);
          blocks.push(termBlock(db, term, start, effEnd, goal.taskbookGoalId ?? ""));
        }
      }
      for (const block of blocks) {
        if (block.kind !== "quantity") continue;
        const records = effectiveQuantityRecords((await quantityHistory(store, block.source.slice("quantity:".length))).filter(r => r.source !== "task"), start, end, today);
        block.items = records.map(r => ({ date: r.date, text: `${r.value >= 0 ? "+" : ""}${r.value}` }));
        block.items.push(...tasks.filter(t => t.source === block.source).map(t => ({ date: t.date, text: `+${t.value} · ${t.note}` })));
        block.items.sort((a, b) => b.date.localeCompare(a.date));
      }
      return blocks;
    } finally {
      db.close();
    }
  }

  if (source.kind === "library") {
    const items: Array<{ date: string; text: string }> = [];
    for (const file of await store.listDir("Personal/Library")) {
      if (!file.endsWith(".md")) continue;
      let data: Record<string, unknown>;
      try {
        data = parseFrontmatter(await store.readFile(`Personal/Library/${file}`)).data;
      } catch {
        continue;
      }
      if (data.status !== "done") continue;
      const finished = data.finished;
      const date =
        typeof finished === "string" && DATE_RE.test(finished) ? finished : "";
      if (date !== "" && (date < start || date > end)) continue;
      const title =
        typeof data.title === "string" ? data.title : file.replace(/\.md$/, "");
      items.push({ date, text: `读完《${title}》` });
    }
    items.sort((a, b) => b.date.localeCompare(a.date));
    return [{ source: "library", kind: "library", items }];
  }

  return [];
}

/** 关联计划条目:taskbook 中 goal 指向该目标的计划(含取消态,保留展示)。 */
async function linkedPlanItems(
  store: VaultStore,
  goal: Goal,
  domain: Domain
): Promise<Array<{ rel: string; state: string; content: string }>> {
  const { document } = await readTaskbook(store, domain);
  return document.plans
    .filter(
      (p) =>
        p.goal !== null &&
        !p.goal.disconnected &&
        (p.goal.rel === goal.rel ||
          (goal.taskbookGoalId !== undefined && p.goal.id === goal.taskbookGoalId))
    )
    .map((p) => ({ rel: p.id, state: p.state, content: p.title }));
}

/** 次数型来源：habit / quantity / event / library。 */
function isCountSource(source: string): boolean {
  const k = parseMetricSource(source).kind;
  return k === "habit" || k === "quantity" || k === "event" || k === "library";
}

/** 汇总目标详情。today(YYYY-MM-DD)用于截断周期与未来数据。 */
export async function goalDetail(
  store: VaultStore,
  dbPath: string,
  goal: Goal,
  today: string,
  domain: Domain = "life"
): Promise<GoalDetail> {
  const progress = await goalProgress(store, dbPath, goal, today, domain);
  const { start, end } = goalPeriod(goal);
  const isCount =
    goal.mode !== "direction" && goal.metric !== undefined && isCountSource(goal.metric.source);
  const months = isCount ? periodMonths(start, end) : [];
  const tasks = (await taskContributions(store, domain)).filter(t => t.goal.rel === goal.rel && t.goal.id === goal.taskbookGoalId && t.source === goal.metric?.source);

  const [monthly, contribs, planItems] = await Promise.all([
    isCount
      ? monthlyCounts(store, dbPath, goal, months, today)
      : Promise.resolve([]),
    contributions(store, dbPath, goal, today, tasks),
    linkedPlanItems(store, goal, domain),
  ]);
  const metricSource = parseMetricSource(goal.metric?.source ?? "");
  if (metricSource.kind === "quantity") {
    const records = (await Promise.all(metricSource.terms.map(t => quantityHistory(store, t.name)))).flat();
    const effective = effectiveQuantityRecords(records.filter(r => r.source !== "task"), start, end, today);
    for (const row of monthly) row.count = effective.filter(r => r.date.startsWith(row.month)).reduce((sum, r) => sum + r.value, 0);
  }
  if (isCount) {
    for (const task of tasks) {
      const month = task.date.slice(0, 7);
      const row = monthly.find(row => row.month === month);
      if (row) row.count += task.value;
      else monthly.push({ month, count: task.value });
    }
    monthly.sort((a, b) => a.month.localeCompare(b.month));
  }

  if (goal.taskbookGoalId) {
    const db = openDb(dbPath);
    try {
      const covered = new Set(contribs.filter(b => b.kind === "event").map(b => b.source));
      const types = db.prepare("SELECT DISTINCT type FROM events WHERE goalId = ? AND start >= ? AND start <= ?")
        .all(goal.taskbookGoalId, start, end < today ? end : today) as { type: string }[];
      for (const { type } of types) {
        if (!covered.has(`event:${type}`)) {
          const rows = db.prepare("SELECT title, start, end FROM events WHERE goalId = ? AND type = ? AND start >= ? AND start <= ? ORDER BY start DESC")
            .all(goal.taskbookGoalId, type, start, end < today ? end : today) as { title: string; start: string; end: string | null }[];
          contribs.push({ source: `event:${type}`, kind: "event", items: rows.map(r => ({ date: r.start, text: r.title + (r.end && r.end !== r.start ? ` · ${r.start}~${r.end}` : "") })) });
        }
      }
    } finally { db.close(); }
  }

  return {
    goal,
    progress,
    time: timeCompare(goal, progress.value, today),
    monthly: monthly.filter(m => m.count !== 0),
    contributions: contribs,
    planItems,
  };
}
