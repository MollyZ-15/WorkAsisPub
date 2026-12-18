import { eligibleTaskContributions } from "./contribution-projection";
import { eligibleLeafPlans } from "./tree";
import type { TaskPlan } from "./types";
import type { QuantityDefinition } from "../quantities/definitions";

export function periodSummary(
  plans: TaskPlan[],
  period: { from: string; to: string },
  events: ReadonlySet<string> = new Set(),
  quantities: Pick<QuantityDefinition, "id" | "name" | "unit">[] = [],
) {
  const inPeriod = (date: string) => date >= period.from && date <= period.to;
  const leaves = eligibleLeafPlans(plans, events);
  const planned = leaves.filter(({ schedule: s }) => s.precision === "day"
    ? s.start <= period.to && s.end >= period.from
    : s.precision === "month" && s.start <= period.to.slice(0, 7) && s.end >= period.from.slice(0, 7));
  const completed = planned.filter(p => p.state === "done").length;
  const next = planned.flatMap(plan => plan.state === "todo" && plan.schedule.precision === "day"
    ? [{ plan, date: plan.schedule.start < period.from ? period.from : plan.schedule.start }]
    : []).sort((a, b) => a.date.localeCompare(b.date) || a.plan.id.localeCompare(b.plan.id))[0] ?? null;
  const gains = eligibleTaskContributions(plans, events).filter(c => inPeriod(c.date)).map(c => {
    const quantity = c.source.startsWith("quantity:");
    const definition = quantity ? quantities.find(q => `quantity:${q.id}` === c.source) : undefined;
    return { ...c, taskId: c.id.slice(5), kind: quantity ? "quantity" as const : "count" as const,
      unit: quantity ? definition?.unit ?? null : "次" };
  });
  // Display aggregates never replace the canonical, individually dated contributions.
  const grouped = new Map<string, { goalRel: string; source: string; kind: "quantity" | "count"; unit: string | null; value: number }>();
  for (const gain of gains) {
    const key = JSON.stringify([gain.goal.rel, gain.source, gain.unit]);
    const previous = grouped.get(key);
    if (previous) previous.value += gain.value;
    else grouped.set(key, { goalRel: gain.goal.rel, source: gain.source, kind: gain.kind, unit: gain.unit, value: gain.value });
  }
  const goalGains = [...grouped.values()].map(gain => ({ ...gain, value: Number(gain.value.toFixed(4)) }));
  return {
    ...period,
    actual: leaves.filter(p => p.state === "done" && p.completedAt && inPeriod(p.completedAt.slice(0, 10))).length,
    unknownCompletionDates: leaves.filter(p => p.state === "done" && !p.completedAt).length,
    planned: planned.length, completed, remaining: planned.length - completed,
    ratio: planned.length ? completed / planned.length : null,
    next, gains, goalGains,
  };
}

export type TaskbookPeriodSummary = ReturnType<typeof periodSummary>;
