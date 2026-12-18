import dayjs from "dayjs";
import type { VaultStore } from "../vault/store";
import { goalPeriod, listGoals, readGoal } from "../goals/goals";
import { parseMetricSource } from "../goals/metric-source";
import { readQuantityDefs } from "../quantities/definitions";
import { quantityHistory } from "../quantities/history";
import { taskContributions } from "../taskbook/contributions";
import { createEntityId } from "../identity";
import { parseFrontmatter, serializeFrontmatter } from "../vault/frontmatter";
import { FactConflictError } from "../vault/records";
import type { CheckedChange } from "./checked-batch";

export type IntegrationTarget = "library";
export interface GoalCandidate {
  rel: string; title: string; goalId?: string; start: string; end: string;
  quantity?: string; eligible: boolean; reason?: string;
  migration: "none" | "library-ledger";
}
export interface GoalMigration {
  goalId: string; goalRel: string; quantity?: string;
  beforeSource: string; afterSource: string; changes: CheckedChange[];
}
export async function integrationGoalCandidates(store: VaultStore, target: IntegrationTarget): Promise<GoalCandidate[]> {
  const { goals, parseErrors } = await listGoals(store);
  if (parseErrors.length) throw new FactConflictError("Goal ownership preflight failed");
  const defs = await readQuantityDefs(store), tasks = await taskContributions(store);
  return Promise.all(goals.map(async goal => {
    const period = goalPeriod(goal), source = goal.metric?.source ?? "", metric = parseMetricSource(source);
    const q = metric.kind === "quantity" && metric.terms.length === 1 ? defs.find(q => q.id === metric.terms[0].name) : undefined;
    let reason: string | undefined;
    if (goal.status !== "active") reason = "Goal is not active";
    else if (!Number.isFinite(goal.metric?.target) || (goal.metric?.target ?? 0) <= 0) reason = "Positive target required";
    else if (goal.sources?.length) reason = "Multiple progress sources are not supported";
    else if (tasks.some(t => t.goal.rel === goal.rel)) reason = "Resolve active task contributions first";
    else if (q) {
      if (q.archived || q.goalRel && q.goalRel !== goal.rel || q.goalId && q.goalId !== goal.taskbookGoalId || goals.some(g => g.rel !== goal.rel && [g.metric?.source, ...(g.sources ?? [])].some(s => s && parseMetricSource(s).kind === "quantity" && s.includes(q.id)))) reason = "Conflicting quantity ownership";
      else if (q.sync) reason = "Goal already bound to another source";
      else if (!["本", "books"].includes(q.unit ?? "")) reason = "Reading unit must be books";
      else if ((await quantityHistory(store, q.id)).some(r => r.effective !== false)) reason = "Existing quantity facts must not be replaced";
    } else if (source !== "library") reason = "Incompatible goal source";
    return { rel: goal.rel, title: goal.title, goalId: goal.taskbookGoalId, ...period, quantity: q?.id, eligible: !reason, reason, migration: "library-ledger" };
  }));
}
export async function prepareGoalMigration(store: VaultStore, target: IntegrationTarget, goalRel: string): Promise<GoalMigration> {
  const candidate = (await integrationGoalCandidates(store, target)).find(g => g.rel === goalRel);
  if (!candidate?.eligible) throw new FactConflictError(candidate?.reason ?? "Goal unavailable");
  const goal = (await readGoal(store, goalRel))!, raw = await store.readTextIfExists(goalRel);
  if (raw === null) throw new FactConflictError("Goal disappeared");
  const { data, body } = parseFrontmatter(raw), goalId = goal.taskbookGoalId ?? createEntityId("g");
  const changes: CheckedChange[] = [];
  const quantity = candidate.quantity;
  const beforeSource = goal.metric!.source, afterSource = "library";
  data.taskbook_goal_id = goalId;
  if (target === "library") data.library_progress_binding = goalId;
  data.metric = { ...data.metric as Record<string, unknown>, source: afterSource };
  const after = serializeFrontmatter(data, body);
  if (raw !== after) changes.push({ rel: goalRel, before: raw, after });
  return { goalId, goalRel, quantity, beforeSource, afterSource, changes };
}
