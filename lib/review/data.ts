import dayjs from "dayjs";
import { VaultStore } from "@/lib/vault/store";
import { DailyNotes, dailyRel } from "@/lib/vault/daily";
import { openDb } from "@/lib/stats/db";
import { readHabitDefs } from "@/lib/habits/definitions";
import { readQuantityDefs } from "@/lib/quantities/definitions";
import { habitWeekdays } from "@/lib/habits/schedule";
import { listGoalsWithProgress } from "@/lib/goals/progress";
import { goalPeriod } from "@/lib/goals/goals";
import { datesOfMonth } from "@/lib/dates";
import { readTaskbook } from "@/lib/taskbook/store";
import type { Domain } from "@/lib/mode";
import { reviewKindOf, reviewWeekDates, type ReviewKind } from "./period";

export { relForReviewId, reviewKindOf } from "./period";

/**
 * 复盘数据区采集(spec §4.6):打卡率、计划完成、目标进度、数量记录、
 * 小记摘录——全部取自统计引擎/vault,与仪表盘同口径。
 * 呈现见 render.ts(文档用 brief,AI 用 context)。
 */

export interface ReviewData {
  id: string;
  kind: ReviewKind;
  from: string;
  to: string;
  /** 习惯:区间打卡次数 / 应打卡天数(与周看板摊天口径一致) */
  habits: Array<{ name: string; done: number; scheduled: number }>;
  /** 计划完成:taskbook 区间内到期计划的 done/total(冒险池不计) */
  plans: { done: number; total: number };
  /** 本期排期涉及的具体计划；状态是当前状态，不代表本期实际完成时间。 */
  planFacts?: Array<{ title: string; notes: string; state: string; completedAt?: string }>;
  goals: Array<{ title: string; category: string; progress: number | null }>;
  quantities: Array<{ name: string; total: number }>;
  notes: Array<{ date: string; text: string }>;
}

/** 复盘覆盖的日期范围(周:周内全部日期;月:整月;年:全年)。 */
export function reviewDates(id: string): string[] {
  const kind = reviewKindOf(id);
  if (kind === "week") return reviewWeekDates(id);
  if (kind === "month") return datesOfMonth(id);
  if (kind === "year") {
    return Array.from({ length: 12 }, (_, month) =>
      datesOfMonth(`${id}-${String(month + 1).padStart(2, "0")}`)
    ).flat();
  }
  return [];
}

export async function gatherReviewData(
  store: VaultStore,
  dbPath: string,
  id: string,
  today: string,
  domain: Domain = "life"
): Promise<ReviewData> {
  const kind = reviewKindOf(id);
  if (kind === null) throw new Error(`非法的复盘 id: ${id}`);
  const dates = reviewDates(id);
  const from = dates[0];
  const to = dates[dates.length - 1];

  // 打卡:索引库区间内次数;应打卡天数按摊天口径逐日累计
  // (work 域无习惯打卡——work-life-parity §5,段恒空,render 不出此节)
  const defs = domain === "life" ? await readHabitDefs(store) : [];
  const doneCounts = new Map<string, number>();
  if (domain === "life") {
    const db = openDb(dbPath);
    try {
      const rows = db
        .prepare(
          "SELECT habit, SUM(done) AS n FROM habit_checks WHERE date BETWEEN ? AND ? GROUP BY habit"
        )
        .all(from, to) as Array<{ habit: string; n: number }>;
      for (const r of rows) doneCounts.set(r.habit, r.n);
    } finally {
      db.close();
    }
  }
  const habits = defs.filter(def => def.deleted ? doneCounts.has(def.id) : !def.archived).map((def) => {
    const days = habitWeekdays(def);
    const scheduled = def.deleted ? 0 :
      days === null
        ? dates.length
        : dates.filter((d) => days.includes((dayjs(d).day() + 6) % 7)).length;
    return { name: def.name, done: doneCounts.get(def.id) ?? 0, scheduled };
  });

  // 计划完成:taskbook 中排期与区间相交的计划(day 按日期相交,month 按月相交;未排期不计)
  const { document: taskbookDoc } = await readTaskbook(store, domain);
  const fromMonth = from.slice(0, 7);
  const toMonth = to.slice(0, 7);
  let done = 0;
  let total = 0;
  const planFacts: NonNullable<ReviewData["planFacts"]> = [];
  for (const plan of taskbookDoc.plans) {
    if (plan.inPool) continue;
    const overlaps =
      plan.schedule.precision === "day"
        ? plan.schedule.start <= to && plan.schedule.end >= from
        : plan.schedule.precision === "month"
          ? plan.schedule.start <= toMonth && plan.schedule.end >= fromMonth
          : false;
    if (!overlaps) continue;
    total++;
    planFacts.push({ title: plan.title, notes: plan.notes, state: plan.state, ...(plan.completedAt ? { completedAt: plan.completedAt } : {}) });
    if (plan.state === "done") done++;
  }

  // 数量记录:区间累计(索引列存 q_ ID,解析回显示名;未知 ID 保留原串)
  // (work 域无数量型行动,段恒空)
  const quantities: Array<{ name: string; total: number }> = [];
  if (domain === "life") {
    const quantityNames = new Map((await readQuantityDefs(store)).map((d) => [d.id, d.name]));
    const db2 = openDb(dbPath);
    try {
      const rows = db2
        .prepare(
          "SELECT name, SUM(value) AS t FROM quantities WHERE date BETWEEN ? AND ? GROUP BY name ORDER BY t DESC"
        )
        .all(from, to) as Array<{ name: string; t: number }>;
      for (const r of rows) quantities.push({ name: quantityNames.get(r.name) ?? r.name, total: r.t });
    } finally {
      db2.close();
    }
  }

  // 目标进度(实时口径,与目标页一致)
  const goals = (await listGoalsWithProgress(store, dbPath, today, domain))
    .filter((g) => g.goal.status === "active")
    .map((g) => ({
      title: g.goal.title,
      category: g.goal.category ?? "未分类",
      progress: g.goal.metric && !g.progress.note
        ? Math.round(g.progress.value * 1000) / 10
        : null,
    }));

  // 小记摘录(依附日记文件,work 域无日记,段恒空——D8:prompt 不见 life 内容)
  const notes: Array<{ date: string; text: string }> = [];
  if (domain === "life") {
    const daily = new DailyNotes(store);
    for (const date of dates) {
      const raw = await store.readFile(dailyRel(date));
      if (raw.trim() === "") continue;
      const day = await daily.readDay(date);
      if (day.notes.trim() !== "") {
        const text = day.notes.trim();
        notes.push({ date, text });
      }
    }
  }

  return { id, kind, from, to, habits, plans: { done, total }, planFacts, goals, quantities, notes };
}

