import type { TaskPlan } from "./types";

/**
 * 逾期判定:todo 且日程尽头早于今天。appleEvents(拉取自苹果日历的事件)除外——
 * 日历事件不适用逾期语义(完成状态仅本地,见 lib/caldav/sync.ts),过去即归档,不进入逾期区。
 */
export function isOverduePlan(p: TaskPlan, today: string, appleEvents?: ReadonlySet<string>): boolean {
  if (appleEvents?.has(p.id)) return false;
  return (
    p.state === "todo" &&
    p.schedule.precision !== "none" &&
    p.schedule.end < (p.schedule.precision === "month" ? today.slice(0, 7) : today)
  );
}
