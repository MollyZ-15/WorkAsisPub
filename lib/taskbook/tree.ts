import type { GoalProgress } from "../goals/progress";
import { TaskbookDataError, type GoalRef, type TaskPlan } from "./types";

function sameGoal(a: GoalRef | null, b: GoalRef | null): boolean {
  return a === null || b === null
    ? a === b
    : a.rel === b.rel && a.id === b.id && !!a.disconnected === !!b.disconnected;
}

function validDate(value: unknown, month: boolean): boolean {
  if (
    typeof value !== "string" ||
    !(month ? /^\d{4}-(0[1-9]|1[0-2])$/ : /^\d{4}-(0[1-9]|1[0-2])-\d{2}$/).test(
      value,
    )
  )
    return false;
  const day = month ? `${value}-01` : value;
  const date = new Date(`${day}T00:00:00Z`);
  return (
    Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === day
  );
}

/** Validate persisted and incoming trees without projecting away unknown fields. */
export function validatePlans(plans: TaskPlan[]): void {
  if (!Array.isArray(plans))
    throw new TaskbookDataError("Plans must be an array");
  const ids = new Map<string, TaskPlan>();
  for (const p of plans) {
    if (
      !p ||
      typeof p.id !== "string" ||
      !p.id.trim() ||
      ids.has(p.id) ||
      typeof p.title !== "string" ||
      !p.title.trim() ||
      typeof p.notes !== "string" ||
      !(p.parentId === null || typeof p.parentId === "string") ||
      !["todo", "done"].includes(p.state)
    )
      throw new TaskbookDataError("Invalid or duplicate plan");
    if (
      p.goal !== null &&
      (!p.goal ||
        typeof p.goal.rel !== "string" ||
        !p.goal.rel.trim() ||
        p.goal.rel.startsWith("/") ||
        p.goal.rel.split(/[\\/]/).includes("..") ||
        (p.goal.id !== undefined &&
          (typeof p.goal.id !== "string" || !p.goal.id.trim())) ||
        (p.goal.disconnected !== undefined &&
          typeof p.goal.disconnected !== "boolean"))
    )
      throw new TaskbookDataError("Invalid goal reference");
    const s = p.schedule;
    if (
      !s ||
      !["none", "month", "day"].includes(s.precision) ||
      (s.precision !== "none" &&
        (!validDate(s.start, s.precision === "month") ||
          !validDate(s.end, s.precision === "month") ||
          s.end < s.start))
    )
      throw new TaskbookDataError("Invalid schedule range");
    if ((p.ddl !== undefined && typeof p.ddl !== "boolean") ||
        (p.ddl && s.precision !== "day"))
      throw new TaskbookDataError("DDL requires an explicit day schedule and boolean flag");
    if (
      p.completedAt !== undefined &&
      (typeof p.completedAt !== "string" ||
        !/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/.test(p.completedAt) ||
        !Number.isFinite(Date.parse(p.completedAt)))
    )
      throw new TaskbookDataError("Invalid completion instant");
    if (
      p.origin !== undefined &&
      !["quick", "unscheduled", "ai", "pack", "apple"].includes(p.origin)
    )
      throw new TaskbookDataError("Invalid plan origin");
    if (p.inPool !== undefined && typeof p.inPool !== "boolean")
      throw new TaskbookDataError("Invalid pool flag");
    if (p.fromPool !== undefined && typeof p.fromPool !== "boolean")
      throw new TaskbookDataError("Invalid from-pool flag");
    if (p.amount !== undefined && (typeof p.amount !== "number" || !Number.isFinite(p.amount) || p.amount < 0))
      throw new TaskbookDataError("Amount must be finite and nonnegative");
    if (p.quantityDate !== undefined && !validDate(p.quantityDate, false))
      throw new TaskbookDataError("请输入有效的数量归属日期");
    if (p.importedEvent !== undefined && typeof p.importedEvent !== "boolean")
      throw new TaskbookDataError("Invalid imported event flag");
    if (p.contribution !== undefined && (!p.contribution || typeof p.contribution.source !== "string" || !/^(quantity|event):.+/.test(p.contribution.source)))
      throw new TaskbookDataError("Invalid contribution binding");
    if (p.inPool && p.fromPool)
      throw new TaskbookDataError("Pool items cannot carry the from-pool mark");
    if (p.inPool && p.parentId !== null)
      throw new TaskbookDataError("Pool items must be top-level");
    ids.set(p.id, p);
  }
  for (const p of plans) {
    if (p.parentId !== null && ids.get(p.parentId)?.inPool)
      throw new TaskbookDataError("Pool items cannot have children");
  }
  const visited = new Set<string>();
  for (const p of plans) {
    const path = new Set<string>();
    let current: TaskPlan | undefined = p;
    while (current && !visited.has(current.id)) {
      if (path.has(current.id)) throw new TaskbookDataError("Cyclic plan tree");
      path.add(current.id);
      if (current.parentId === null) break;
      const parent = ids.get(current.parentId);
      if (!parent || !sameGoal(current.goal, parent.goal))
        throw new TaskbookDataError("Missing or cross-goal parent");
      current = parent;
    }
    for (const id of path) visited.add(id);
  }
}

export function rollupPlans(plans: TaskPlan[], now: string, appleEvents: ReadonlySet<string> = new Set()): TaskPlan[] {
  validatePlans(plans);
  const result = plans.map((p) => ({ ...p }));
  const children = new Map<string, TaskPlan[]>();
  for (const p of result)
    if (p.parentId !== null)
      children.set(p.parentId, [...(children.get(p.parentId) ?? []), p]);
  const stack = result.filter((p) => p.parentId === null);
  const ordered: TaskPlan[] = [];
  const eligible = new Set(eligibleLeafPlans(plans, appleEvents).map(p => p.id));
  const counts = new Map<string, { current: number; target: number }>();
  while (stack.length) {
    const p = stack.pop()!;
    ordered.push(p);
    stack.push(...(children.get(p.id) ?? []));
  }
  for (const p of ordered.reverse()) {
    const descendants = children.get(p.id) ?? [];
    const count = { current: eligible.has(p.id) && p.state === "done" ? 1 : 0, target: eligible.has(p.id) ? 1 : 0 };
    for (const child of descendants) {
      const childCount = counts.get(child.id)!;
      count.current += childCount.current;
      count.target += childCount.target;
    }
    counts.set(p.id, count);
    if (!descendants.length || !count.target) continue;
    const state = count.current === count.target ? "done" : "todo";
    if (state !== p.state) {
      p.state = state;
      if (state === "done") p.completedAt = now;
      else delete p.completedAt;
    }
  }
  return result;
}

/** Structural leaves only; excluded ancestors suppress their entire subtree. */
export function eligibleLeafPlans(
  plans: TaskPlan[],
  appleEvents: ReadonlySet<string> = new Set(),
  rootId?: string,
): TaskPlan[] {
  validatePlans(plans);
  const byId = new Map(plans.map(p => [p.id, p]));
  const parents = new Set(plans.map(p => p.parentId));
  return plans.filter(p => {
    if (parents.has(p.id)) return false;
    let inBranch = rootId === undefined;
    let current: TaskPlan | undefined = p;
    while (current) {
      if (current.inPool || current.goal?.disconnected || current.importedEvent || appleEvents.has(current.id)) return false;
      if (current.id === rootId) inBranch = true;
      current = current.parentId === null ? undefined : byId.get(current.parentId);
    }
    return inBranch;
  });
}

function leafProgress(leaves: TaskPlan[]): GoalProgress {
  const current = leaves.filter(p => p.state === "done").length;
  return { current, target: leaves.length, value: leaves.length ? current / leaves.length : 0 };
}

export function branchProgress(
  plans: TaskPlan[],
  id: string,
  appleEvents: ReadonlySet<string> = new Set(),
): GoalProgress {
  return leafProgress(eligibleLeafPlans(plans, appleEvents, id));
}

/** Existing export retained; outcomes now contribute through equal eligible leaves. */
export function directOutcomeProgress(
  plans: TaskPlan[],
  goal: GoalRef,
  appleEvents: ReadonlySet<string> = new Set(),
): GoalProgress {
  const outcomes = eligibleLeafPlans(plans, appleEvents).filter(
    (p) =>
      !goal.disconnected &&
      sameGoal(p.goal, goal),
  );
  return leafProgress(outcomes);
}

export function branchPlans(
  plans: TaskPlan[],
  goal: GoalRef,
  parentId: string | null,
  month: string | null,
): Array<{ plan: TaskPlan; descendantInMonth: boolean }> {
  validatePlans(plans);
  if (month !== null && !validDate(month, true))
    throw new TaskbookDataError("Invalid month");
  const scoped = plans.filter(
    (p) =>
      !p.goal?.disconnected && !goal.disconnected && sameGoal(p.goal, goal),
  );
  const byId = new Map(scoped.map((p) => [p.id, p]));
  const visible = new Set<string>();
  const descendants = new Set<string>();
  for (const p of scoped) {
    const s = p.schedule;
    const matches =
      month === null ||
      s.precision === "none" ||
      (s.start.slice(0, 7) <= month && s.end.slice(0, 7) >= month);
    if (!matches) continue;
    visible.add(p.id);
    let parent = p.parentId;
    while (parent !== null) {
      visible.add(parent);
      if (month !== null && s.precision !== "none") descendants.add(parent);
      parent = byId.get(parent)?.parentId ?? null;
    }
  }
  return scoped
    .filter((p) => p.parentId === parentId && visible.has(p.id))
    .map((plan) => ({ plan, descendantInMonth: descendants.has(plan.id) }));
}
