/**
 * metric.source 字符串的唯一解析入口。
 *
 * 合法形式：
 * - `habit:<名称>` / `quantity:<名称>` / `event:<名称>`，可用 `" + "` 连接多个
 *   同类型项（多源求和的数据层支持见后续任务，消费点目前只处理单 term）；
 * - 固定来源 `library` / `plans` / `manual`；
 * - 其余一律归为 unknown（保留原始串，format 可还原）。
 */

import { isEntityId } from "../identity";

export type MetricSourceTerm =
  | { kind: "habit"; name: string }
  | { kind: "quantity"; name: string }
  | { kind: "event"; name: string };

export type MetricSource =
  | { kind: "habit" | "quantity" | "event"; terms: MetricSourceTerm[] } // 同类型可多项
  | { kind: "library" | "plans" | "manual" }
  | { kind: "unknown"; raw: string };

const TERM_RE = /^(habit|quantity|event):(.+)$/;
const FIXED_KINDS = ["library", "plans", "manual"] as const;

/** Legacy prose links ignore a leading icon; entity references use metric terms. */
export function linkMatches(target: string, title: string): boolean {
  const strip = (value: string) => value.replace(/^[^\p{L}\p{N}]+/u, "").trim();
  return strip(target) === strip(title);
}

export function parseMetricSource(raw: string): MetricSource {
  for (const kind of FIXED_KINDS) {
    if (raw === kind) return { kind };
  }
  const parts = raw.split(" + ");
  const terms: MetricSourceTerm[] = [];
  for (const part of parts) {
    const m = TERM_RE.exec(part);
    if (!m) return { kind: "unknown", raw };
    if ((m[1] === "habit" && !isEntityId(m[2], "h")) || (m[1] === "quantity" && !isEntityId(m[2], "q"))) return { kind: "unknown", raw };
    terms.push({ kind: m[1] as MetricSourceTerm["kind"], name: m[2] });
  }
  const kind = terms[0].kind;
  if (terms.some((t) => t.kind !== kind)) return { kind: "unknown", raw };
  return { kind, terms };
}

/** 与 parseMetricSource 互逆：format(parse(s)) === s 对全部合法串成立。 */
export function formatMetricSource(source: MetricSource): string {
  switch (source.kind) {
    case "habit":
    case "quantity":
    case "event":
      return source.terms.map((t) => `${t.kind}:${t.name}`).join(" + ");
    case "unknown":
      return source.raw;
    default:
      return source.kind;
  }
}

/** 按来源给进度数值配单位;无单位的来源返回空串。 */
export function progressUnit(source: MetricSource): string {
  switch (source.kind) {
    case "habit":
    case "event":
      return "次";
    case "library":
      return "本";
    default:
      return "";
  }
}
