import dayjs from "dayjs";
import { modePath, type Domain } from "../mode";

export interface TaskbookContext {
  workspace: "goals" | "habits";
  rail: "goals" | "pool";
  exec: "today" | "week" | "month";
  goal: string;
  parent: string;
  month: string;
  date: string;
  mode: "decompose" | "arrange";
  view: "list" | "month" | "week" | "day";
  period: "month" | "all";
  filter: "all" | "today" | "week";
}

export function readContext(
  search: Pick<URLSearchParams, "get">,
  today: string,
): TaskbookContext {
  const date = search.get("date") ?? "";
  const anchor = /^\d{4}-\d{2}-\d{2}$/.test(date) &&
    dayjs(date).format("YYYY-MM-DD") === date ? date : today;
  const month = search.get("month") ?? "";
  const view = search.get("view");
  const filter = search.get("filter");
  const execParam = search.get("exec");
  const tierParam = search.get("tier");
  /** tier 是日页入口的输入别名:day→today;不出现在 contextHref 输出。 */
  const tierExec =
    tierParam === "day"
      ? "today"
      : tierParam === "week" || tierParam === "month"
        ? tierParam
        : null;
  const parsedView =
    view === "month" || view === "week" || view === "day" ? view : "list";
  return {
    workspace: search.get("workspace") === "habits" ? "habits" : "goals",
    rail: search.get("rail") === "pool" ? "pool" : "goals",
    exec:
      execParam === "today" || execParam === "week" || execParam === "month"
        ? execParam
        : (tierExec ??
          (parsedView === "month" || parsedView === "week"
            ? parsedView
            : "today")),
    goal: search.get("goal") ?? "",
    parent: search.get("parent") ?? "",
    month: /^\d{4}-(0[1-9]|1[0-2])$/.test(month) ? month : anchor.slice(0, 7),
    date: anchor,
    mode: search.get("mode") === "arrange" ? "arrange" : "decompose",
    view: parsedView,
    period: search.get("period") === "all" ? "all" : "month",
    filter: filter === "today" || filter === "week" ? filter : "all",
  };
}

/** domain 缺省 life:未表态的调用方都在生活侧(work-life-parity D3)。 */
export function contextHref(context: TaskbookContext, domain: Domain = "life"): string {
  return `${modePath(domain, "/taskbook")}?${new URLSearchParams({ ...context }).toString()}`;
}

/** 日页统一入口:任务书日视图定位到指定日期。 */
export function taskbookDayHref(date: string, domain: Domain = "life"): string {
  return `${modePath(domain, "/taskbook")}?date=${date}&tier=day`;
}

export { calendarDays, shiftSchedule } from "@/lib/plan-view";

export function moveItem(
  items: string[],
  source: string,
  target: string,
): string[] {
  const from = items.indexOf(source),
    to = items.indexOf(target);
  if (from < 0 || to < 0) return items;
  const result = [...items];
  result.splice(from, 1);
  result.splice(to, 0, source);
  return result;
}
