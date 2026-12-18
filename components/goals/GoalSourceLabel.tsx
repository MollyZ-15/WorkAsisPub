"use client";

import useSWR from "swr";
import { parseMetricSource } from "@/lib/goals/metric-source";
import { quantityDisplayName } from "@/lib/quantities/display";

type Definition = { id: string; name: string; goalRel?: string; goalId?: string; unit?: string };

async function fetchDefinitions(url: string) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Source definitions unavailable: ${response.status}`);
  return response.json();
}

/** Display only: never use the resolved text as a persisted metric source. */
export default function GoalSourceLabel({ source }: { source?: string }) {
  const text = source ?? "manual";
  // metricDescription omits the first term's kind inside these wrappers.
  const description = /^(关联习惯「|数量「)([^」]+)(」(?:累计)?(?: · 目标 .+)?)$/.exec(text);
  const prefix = description?.[1] ?? (text.startsWith("来源 ") ? "来源 " : "");
  const suffix = description?.[3] ?? text.match(/ · 目标 .+$/)?.[0] ?? "";
  const body = description?.[2] ?? text.slice(prefix.length, suffix ? -suffix.length : undefined);
  const terms = body.split(" + ").map((term, index) => {
    const kind = description && index === 0 ? (prefix === "关联习惯「" ? "habit:" : "quantity:") : "";
    const parsed = parseMetricSource(kind + term);
    return { text: term, kind, parsed };
  });
  const { data: habits } = useSWR<{ habits: Definition[] }>(
    terms.some(term => term.parsed.kind === "habit") ? "/api/habits/definitions" : null,
    fetchDefinitions,
  );
  const { data: quantities } = useSWR<{ quantities: Definition[] }>(
    terms.some(term => term.parsed.kind === "quantity") ? "/api/quantities/definitions" : null,
    fetchDefinitions,
  );
  return prefix + terms.map(({ text: term, kind, parsed }) => {
    if (parsed.kind !== "habit" && parsed.kind !== "quantity") {
      if (parsed.kind === "event") return "事件记录";
      if (parsed.kind === "unknown") return term.includes(":") || term.startsWith("Personal/") ? "尚未接入" : term;
      return ({ manual: "手动进度", library: "图书馆", plans: "关联计划" } as Record<string, string>)[parsed.kind] ?? "进度来源";
    }
    const definitions = parsed.kind === "habit" ? habits?.habits : quantities?.quantities;
    const definition = definitions?.find(definition => definition.id === parsed.terms[0].name);
    if (parsed.kind === "quantity" && definition && quantityDisplayName(definition) !== definition.name) return quantityDisplayName(definition);
    const name = definition?.name ?? "名称不可用";
    return name;
  }).join(" + ") + suffix;
}
