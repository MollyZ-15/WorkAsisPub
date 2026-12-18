import dayjs from "dayjs";

/**
 * 两个域共用的排期视图层：区间类型、区间筛选、日历格算法。
 *
 * **这个文件谁也不 import**（除了 dayjs）。它不认识目标、项目、习惯、任务书——
 * 只认识「一个带起止区间的可排期条目」。`lib/taskbook/*` 与 `components/taskbook/*`
 * 从它取(life 与 work 两域的任务书共用同一套排期模型)。
 *
 * 放在 `lib/` 而不是 `components/`：它是纯 TS、没有 JSX，而且 `lib/taskbook/context.ts`
 * 要 re-export 它——反过来会让 lib 依赖 components，层次就倒了。
 *
 * 形状与 Life 的 `Schedule` 逐字相同；Life 侧的 `Schedule` 现在就是从这里 re-export 的，
 * 所以两个域拿到的是同一个类型，不是两个长得像的类型。
 */

export type Schedule =
  | { precision: "none" }
  | { precision: "month"; start: string; end: string }
  | { precision: "day"; start: string; end: string };

/**
 * 一个任务在日历视图里被用到的**全部**字段。再多一个字段就说明这个组件
 * 还没真正泛型化——把域特有的东西留在调用方的 `renderPlan` 里。
 */
export interface SchedulablePlan {
  id: string;
  parentId: string | null;
  title: string;
  state: "todo" | "done";
  schedule: Schedule;
  /**
   * 颜色键。Life 填目标 rel，Work 填项目 rel——视图只当成一个不透明字符串，
   * 哈希成颜色。名字故意不叫 `goal`。
   */
  colorKey?: string;
  /** 来自外部日历的事件。没有这个概念的域不填，效果等于 false。 */
  importedEvent?: boolean;
}

/** 某一天落在区间内的条目。`precision === "day"` 这个条件不能少——少了它，跨月的计划会在整月里天天冒头。 */
export function plansOnDate<T extends SchedulablePlan>(
  plans: T[],
  date: string,
): T[] {
  return plans.filter(
    (p) =>
      p.schedule.precision === "day" &&
      p.schedule.start <= date &&
      p.schedule.end >= date,
  );
}

/** 日历格里真正要执行的条目；父任务的跨度是背景，不是每日义务。 */
export function calendarPlansOnDate<T extends SchedulablePlan>(
  plans: T[],
  date: string,
): T[] {
  const parents = new Set(plans.map((p) => p.parentId));
  return plansOnDate(plans, date).filter((p) => !parents.has(p.id));
}

/** 周一起算的一周 / 一月（补齐整周）的日期序列。 */
export function calendarDays(
  date: string,
  view: "month" | "week" | "day",
): string[] {
  const anchor = dayjs(date);
  if (view === "day") return [date];
  const first = view === "month" ? anchor.startOf("month") : anchor;
  const start = first.subtract((first.day() + 6) % 7, "day");
  const length =
    view === "week"
      ? 7
      : Math.ceil((anchor.daysInMonth() + ((first.day() + 6) % 7)) / 7) * 7;
  return Array.from({ length }, (_, i) =>
    start.add(i, "day").format("YYYY-MM-DD"),
  );
}

/**
 * 把一条日精度区间平移到新的一天，**跨度天数不变**。
 *
 * 跨期条目的拖拽改期靠它：`9/20–9/30` 拖到 `10/5` 得到 `10/5–10/15`，不是压成一天。
 * 月精度与未排期直接抛错——这两种要改就得显式改精度，不能靠拖拽悄悄改掉。
 */
export function shiftSchedule(schedule: Schedule, date: string): Schedule {
  if (schedule.precision !== "day")
    throw new Error("Use the editor to explicitly change schedule precision");
  const duration = dayjs(schedule.end).diff(dayjs(schedule.start), "day");
  return {
    precision: "day",
    start: date,
    end: dayjs(date).add(duration, "day").format("YYYY-MM-DD"),
  };
}
