import type { GoalMetric } from "./goals";
import { parseMetricSource } from "./metric-source";

/**
 * 进度来源的人类可读说明,如「关联习惯『运动』 · 全年 120 次」。
 * 目标页卡片与仪表盘年度目标区块共用。
 */
export function metricDescription(metric: GoalMetric | undefined): string {
  if (!metric) return "未设置进度来源";
  const s = metric.source;
  const source = parseMetricSource(s);
  let label: string;
  if (source.kind === "habit") label = `关联习惯「${source.terms.map(t => t.name).join(" + habit:")}」`;
  else if (source.kind === "quantity") label = `数量「${source.terms.map(t => t.name).join(" + quantity:")}」累计`;
  else if (s === "library") label = "图书馆读完";
  else if (s === "plans") label = "关联计划勾选比例";
  else if (s === "manual") return "手动百分比";
  else label = `来源 ${s}`;
  return metric.target !== undefined ? `${label} · 目标 ${metric.target}` : label;
}
