import { eligibleLeafPlans } from "./tree";
import type { TaskPlan } from "./types";

/** Shared authority: only explicitly bound, eligible completed roots produce facts. */
export function eligibleTaskContributions(plans: TaskPlan[], events: ReadonlySet<string> = new Set()) {
  return plans.filter((p): p is TaskPlan & { goal: NonNullable<TaskPlan["goal"]>; contribution: NonNullable<TaskPlan["contribution"]>; completedAt: string } => {
    if (p.parentId !== null || !p.goal || !p.contribution || p.state !== "done" || !p.completedAt) return false;
    // A stale done root with unfinished eligible descendants contributes nothing.
    const leaves = eligibleLeafPlans(plans, events, p.id);
    return leaves.length > 0 && leaves.every(leaf => leaf.state === "done");
  }).map(p => ({
    id: `task:${p.id}`, goal: p.goal, source: p.contribution.source,
    date: p.contribution.source.startsWith("quantity:") ? p.quantityDate ?? p.completedAt.slice(0, 10) : p.completedAt.slice(0, 10), createdAt: p.completedAt,
    value: p.contribution.source.startsWith("quantity:") ? p.amount! : 1,
    note: p.title,
  }));
}
