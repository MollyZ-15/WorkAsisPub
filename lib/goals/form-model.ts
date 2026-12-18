import type { GoalInput, GoalMetric } from "./goals";
import { isEntityId } from "../identity";

/**
 * 目标表单的 metric 纯计算:
 * 主指标单来源(habit/quantity 可多名 " + " 求和;event 按类型计数)。
 */

export type GoalFormSourceKind =
  | "habit"
  | "quantity"
  | "event"
  | "library"
  | "plans"
  | "manual"
  | "existing";

export interface GoalFormSourceState {
  kind: GoalFormSourceKind;
  habitName: string;
  quantityNames: string[];
  eventType: string;
  /** kind === "existing" 时保留的原 metric */
  existingMetric?: GoalMetric;
}

export type MetricResult =
  | { metric: GoalInput["metric"] }
  | { error: string };

export function buildMetric(state: GoalFormSourceState): MetricResult {
  switch (state.kind) {
    case "existing":
      return { metric: state.existingMetric };
    case "habit": {
      const name = state.habitName.trim();
      if (!isEntityId(name, "h")) return { error: "请选择或新建一个习惯" };
      return { metric: { source: `habit:${name}` } };
    }
    case "quantity": {
      const names = state.quantityNames.map((n) => n.trim()).filter((n) => n !== "");
      if (names.length === 0 || names.some(name => !isEntityId(name, "q"))) return { error: "请选择数量定义" };
      return { metric: { source: names.map((n) => `quantity:${n}`).join(" + ") } };
    }
    case "event": {
      const type = state.eventType.trim();
      if (type === "") return { error: "事件类型不能为空(如:travel)" };
      return { metric: { source: `event:${type}` } };
    }
    case "library":
      return { metric: { source: "library" } };
    case "plans":
      return { metric: { source: "plans" } };
    case "manual":
      return { metric: { source: "manual" } };
  }
}
