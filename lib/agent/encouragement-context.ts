import dayjs from "dayjs";
import type { VaultStore } from "@/lib/vault/store";
import { DailyNotes } from "@/lib/vault/daily";
import { habitsView } from "@/lib/habits/view";
import { listGoalsWithProgress } from "@/lib/goals/progress";
import { listAchievements } from "@/lib/achievements/achievements";
import { readTaskbook } from "@/lib/taskbook/store";
import { listBooks } from "@/lib/library/library";
import type { TaskPlan } from "@/lib/taskbook/types";

/**
 * 今日鼓励的数据上下文:目标进度、打卡、最近成就、今日计划、DDL、
 * 在读的书、小记摘要。单个数据源失败按空降级,不拖垮整体生成。
 *
 * nearGoal/doneGoal 只在「当天刚跨过节点」(≥80% / ≥100%)时出现:
 * 快完成的目标天天提会腻,里程碑当天提一下就好。
 */
export interface EncouragementContext {
  nearGoal: string | null;
  doneGoal: string | null;
  habitsDone: string[];
  habitsTodo: string[];
  achievements: string[];
  plansToday: string[];
  ddlToday: string[];
  ddlOverdue: string[];
  books: string[];
  noteExcerpt: string;
}

/**
 * 目标进度与昨天对比:只保留当天刚跨过节点的(昨天 < 阈值 ≤ 今天),
 * 已在节点之上的目标不再重复提及。manual/plans 等不随日期截断的来源
 * 两天读数相同,自然不会重复出现。
 */
async function goalsSection(
  store: VaultStore,
  indexDb: string,
  today: string
): Promise<Pick<EncouragementContext, "nearGoal" | "doneGoal">> {
  try {
    const yesterday = dayjs(today).subtract(1, "day").format("YYYY-MM-DD");
    const [goals, prevGoals] = await Promise.all([
      listGoalsWithProgress(store, indexDb, today),
      listGoalsWithProgress(store, indexDb, yesterday),
    ]);
    const prev = new Map(
      prevGoals.map(({ goal, progress }) => [goal.rel, progress.value])
    );
    const active = goals.filter(({ goal }) => goal.status === "active");
    const newlyCrossed = (threshold: number) =>
      active.filter(
        ({ goal, progress }) =>
          progress.value >= threshold && (prev.get(goal.rel) ?? 0) < threshold
      );
    const near = newlyCrossed(0.8)
      .filter(({ progress }) => progress.value < 1)
      .sort((a, b) => b.progress.value - a.progress.value)[0];
    const done = newlyCrossed(1)[0];
    return {
      nearGoal: near
        ? `${near.goal.title}(${Math.round(near.progress.value * 100)}%)`
        : null,
      doneGoal: done ? done.goal.title : null,
    };
  } catch {
    return { nearGoal: null, doneGoal: null };
  }
}

async function habitsSection(
  store: VaultStore,
  indexDb: string,
  today: string
): Promise<Pick<EncouragementContext, "habitsDone" | "habitsTodo">> {
  try {
    const habits = await habitsView(store, indexDb, today);
    return {
      habitsDone: habits.filter((h) => h.doneToday).map((h) => h.name),
      habitsTodo: habits.filter((h) => !h.doneToday).map((h) => h.name),
    };
  } catch {
    return { habitsDone: [], habitsTodo: [] };
  }
}

/** 最近 7 天最多 3 条成就,如 "跑完第一个10公里(09-08)"。 */
async function achievementsSection(
  store: VaultStore,
  today: string
): Promise<string[]> {
  try {
    const { achievements } = await listAchievements(store);
    const from = dayjs(today).subtract(6, "day").format("YYYY-MM-DD");
    return achievements
      .filter((a) => a.date >= from && a.date <= today)
      .slice(0, 3)
      .map((a) => `${a.title}(${a.date.slice(5)})`);
  } catch {
    return [];
  }
}

/** 排到今天 = precision day 且 start ≤ today ≤ end;已完成的不再当今日计划提;逾期口径同 taskbook UI。 */
async function taskbookSection(
  store: VaultStore,
  today: string
): Promise<
  Pick<EncouragementContext, "plansToday" | "ddlToday" | "ddlOverdue">
> {
  try {
    const { document } = await readTaskbook(store);
    const plans = document.plans;
    const inToday = (p: TaskPlan) =>
      p.schedule.precision === "day" &&
      p.schedule.start <= today &&
      p.schedule.end >= today;
    const isOverdue = (p: TaskPlan) =>
      p.state === "todo" &&
      p.schedule.precision !== "none" &&
      p.schedule.end <
        (p.schedule.precision === "month" ? today.slice(0, 7) : today);
    return {
      plansToday: plans
        .filter((p) => inToday(p) && p.state !== "done")
        .map((p) => p.title),
      ddlToday: plans
        .filter(
          (p) =>
            p.state === "todo" &&
            p.schedule.precision === "day" &&
            p.schedule.end === today
        )
        .map((p) => p.title),
      ddlOverdue: plans.filter(isOverdue).map((p) => p.title),
    };
  } catch {
    return { plansToday: [], ddlToday: [], ddlOverdue: [] };
  }
}

/** 在读且 lastReadAt 落在今天/昨天,如 "《活着》(68%)"。 */
async function booksSection(
  store: VaultStore,
  today: string
): Promise<string[]> {
  try {
    const yesterday = dayjs(today).subtract(1, "day").format("YYYY-MM-DD");
    const books = await listBooks(store);
    return books
      .filter(
        (b) =>
          b.status === "reading" &&
          b.lastReadAt !== undefined &&
          (b.lastReadAt.slice(0, 10) === today ||
            b.lastReadAt.slice(0, 10) === yesterday)
      )
      .map(
        (b) =>
          `《${b.title}》${b.progress !== undefined ? `(${b.progress}%)` : ""}`
      );
  } catch {
    return [];
  }
}

/** 今天及前三天的完整小记，按归属日期标注；补写也会进入缓存指纹。 */
async function noteSection(store: VaultStore, today: string): Promise<string> {
  const daily = new DailyNotes(store);
  const notes = await Promise.all(Array.from({ length: 4 }, async (_, offset) => {
    const date = dayjs(today).subtract(offset, "day").format("YYYY-MM-DD");
    try {
      const day = await daily.readDay(date);
      const text = day.notes.trim();
      // 空模板只有标题、空列表项时不构成生活素材。
      const body = text.replace(/^#{1,6} .*$/gm, "").replace(/^\s*(?:\d+\.|[-*])\s*$/gm, "").trim();
      return body ? `[${date}${offset === 0 ? " 今天" : offset === 1 ? " 昨天" : ""}]\n${text}` : "";
    } catch { return ""; }
  }));
  return notes.filter(Boolean).join("\n\n");
}

export async function buildEncouragementContext(
  store: VaultStore,
  indexDb: string,
  today: string
): Promise<EncouragementContext> {
  const [goals, habits, achievements, taskbook, books, noteExcerpt] =
    await Promise.all([
      goalsSection(store, indexDb, today),
      habitsSection(store, indexDb, today),
      achievementsSection(store, today),
      taskbookSection(store, today),
      booksSection(store, today),
      noteSection(store, today),
    ]);
  return {
    ...goals,
    ...habits,
    achievements,
    ...taskbook,
    plansToday: taskbook.plansToday,
    books,
    noteExcerpt,
  };
}
