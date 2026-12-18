import { isValidDate } from "@/lib/date";
import { parseMetricSource } from "@/lib/goals/metric-source";
import type { EventFactRequest } from "@/lib/hooks/useEvents";

/** 事件表单状态(EventDialog 受控值);提交前经 buildEventFactRequest 校验转换。 */
export interface EventFormState {
  /** add 模式由对话框挂载时生成;update 模式为原事件 id */
  id?: string;
  type: string;
  title: string;
  start: string;
  multiDay: boolean;
  end: string;
  peopleText: string;
  note: string;
  /** update 模式原 start,用于移动检测(fromDate) */
  originalStart?: string;
}

/** people 输入按中英文逗号/顿号/分号分隔,去空白去重;空 → undefined。 */
export function parsePeople(text: string): string[] | undefined {
  const people = [...new Set(text.split(/[,，、;；]/).map((p) => p.trim()).filter((p) => p !== ""))];
  return people.length > 0 ? people : undefined;
}

/**
 * 表单状态 → EventFactRequest(update 全量替换:空字段省略即删除;
 * start 变化 = 移动,fromDate 带原 start)。非法返回 { error }。
 */
export function buildEventFactRequest(state: EventFormState): EventFactRequest | { error: string } {
  if (!state.id) return { error: "缺少事件 id" };
  const title = state.title.trim();
  if (title === "") return { error: "标题不能为空" };
  const type = state.type.trim();
  if (type === "") return { error: "事件类型不能为空" };
  if (!isValidDate(state.start)) return { error: "开始日期须为 YYYY-MM-DD" };
  let end: string | undefined;
  if (state.multiDay) {
    if (!isValidDate(state.end)) return { error: "结束日期须为 YYYY-MM-DD" };
    if (state.end < state.start) return { error: "结束日期不能早于开始日期" };
    if (state.end !== state.start) end = state.end;
  }
  const note = state.note.trim();
  const people = parsePeople(state.peopleText);
  const base = {
    id: state.id,
    date: state.start,
    type,
    title,
    start: state.start,
    ...(end !== undefined ? { end } : {}),
    ...(people !== undefined ? { people } : {}),
    ...(note !== "" ? { note } : {}),
  };
  if (state.originalStart !== undefined) {
    return {
      action: "update",
      ...base,
      ...(state.originalStart !== state.start ? { fromDate: state.originalStart } : {}),
    };
  }
  return { action: "add", ...base };
}

export interface EventTypeGroup {
  category: string;
  types: string[];
}

interface GoalLike {
  category?: string;
  metric?: { source: string };
  sources?: string[];
}

/** 从目标列表提取所有声明过的 event 类型,按目标分类分组(首次出现决定归属与顺序)。 */
export function parseEventTypes(goals: GoalLike[]): EventTypeGroup[] {
  const groups: EventTypeGroup[] = [];
  const seen = new Set<string>();
  for (const goal of goals) {
    const types: string[] = [];
    const collect = (raw: string | undefined) => {
      const parsed = parseMetricSource(raw ?? "");
      if (parsed.kind !== "event") return;
      for (const term of parsed.terms) {
        if (!seen.has(term.name)) {
          seen.add(term.name);
          types.push(term.name);
        }
      }
    };
    collect(goal.metric?.source);
    for (const s of goal.sources ?? []) collect(s);
    if (types.length > 0) groups.push({ category: goal.category?.trim() || "未分类", types });
  }
  return groups;
}
