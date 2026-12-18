import { createHash } from "node:crypto";
import { tryAppDbPath } from "../env";
import { listEventPlanIds } from "../caldav/mapping";
import { withMilestones } from "../achievements/milestones";
import { VaultConflictError, type VaultStore } from "../vault/store";
import { eligibleLeafPlans, rollupPlans, validatePlans } from "./tree";
import { eligibleTaskContributions } from "./contribution-projection";
import { readGoal, listGoals, goalPeriod } from "../goals/goals";
import { parseMetricSource } from "../goals/metric-source";
import { readQuantityDefs } from "../quantities/definitions";
import { readHabitDefs } from "../habits/definitions";
import { quantityValueLock, quantityEntries } from "../quantities/history";
import { parseFrontmatter } from "../vault/frontmatter";
import { taskbookRel } from "../domain-data";
import type { Domain } from "../mode";
import {
  TaskbookConflictError,
  TaskbookDataError,
  type NavigationOrder,
  type GoalRef,
  type TaskPlan,
  type TaskState,
  type TaskbookDocument,
  type TaskbookMutation,
  type TaskbookSnapshot,
} from "./types";
export { TaskbookConflictError, TaskbookDataError } from "./types";

/** 缺省 life:未显式表态的调用方都是生活侧(见 lib/mode.ts parseDomainFilter 同原则)。 */
const hash = (text: string | null) =>
  createHash("sha256")
    .update(text === null ? "taskbook:missing" : text)
    .digest("hex");
function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function validateOrder(order: NavigationOrder): void {
  const strings = (value: unknown) =>
    Array.isArray(value) &&
    value.every((s) => typeof s === "string" && s.trim()) &&
    new Set(value).size === value.length;
  if (
    !record(order) ||
    !strings(order.categories) ||
    !record(order.goals) ||
    Object.values(order.goals).some(
      (v) =>
        !record(v) ||
        !["priority", "custom"].includes(String(v.mode)) ||
        !strings(v.rels),
    )
  )
    throw new TaskbookDataError("Invalid navigation order");
}
function parse(text: string | null): TaskbookDocument {
  if (text === null)
    return {
      version: 1,
      plans: [],
      order: { categories: [], goals: {} },
      receipts: {},
    };
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new TaskbookDataError("Invalid taskbook JSON");
  }
  if (!record(data) || data.version !== 1 || !record(data.receipts))
    throw new TaskbookDataError("Unsupported or invalid taskbook document");
  for (const receipt of Object.values(data.receipts))
    if (
      !record(receipt) ||
      typeof receipt.payloadHash !== "string" ||
      !receipt.payloadHash
    )
      throw new TaskbookDataError("Invalid operation receipt");
  const document = data as unknown as TaskbookDocument;
  validatePlans(document.plans);
  validateOrder(document.order);
  return document;
}
export async function readTaskbook(
  store: VaultStore,
  domain: Domain = "life",
): Promise<TaskbookSnapshot> {
  const text = await store.readTextIfExists(taskbookRel(domain));
  return { document: parse(text), etag: hash(text) };
}
export async function mutateTaskbook(
  store: VaultStore,
  mutation: TaskbookMutation,
  now: string,
  appleEvents: ReadonlySet<string> = new Set(),
  mappingDb: string | null = tryAppDbPath(),
  sourceWrite = false,
  domain: Domain = "life",
): Promise<TaskbookSnapshot> {
  // work 域:无 caldav 映射、无成就里程碑扫描(习惯/数量里程碑是 life 概念)
  if (domain === "work")
    return mutateTaskbookWithoutMilestones(store, mutation, now, appleEvents, null, sourceWrite, domain);
  const write = () => mutateTaskbookWithoutMilestones(store, mutation, now, appleEvents, mappingDb, sourceWrite, domain);
  return withMilestones(store, write, undefined, false, undefined, async () => {
    const command = mutation?.command;
    if (command?.kind === "order" || command?.kind === "schedule") return false;
    if (command?.kind === "edit" && command.patch &&
      Object.keys(command.patch).every(field => ["title", "notes", "schedule", "ddl"].includes(field))) return false;
    if (command?.kind === "create") {
      const plan = command.plan;
      return !plan || plan.parentId !== null || plan.goal !== null || plan.contribution !== undefined;
    }
    if (command?.kind === "remove" || command?.kind === "state") {
      const { document, etag } = await readTaskbook(store, domain);
      if (etag !== mutation.expectedEtag) return false;
      const plan = document.plans.find(plan => plan.id === command.id);
      return !!plan && (plan.parentId !== null || plan.goal !== null || plan.contribution !== undefined || document.plans.some(child => child.parentId === plan.id));
    }
    return true;
  });
}

async function mutateTaskbookWithoutMilestones(
  store: VaultStore,
  mutation: TaskbookMutation,
  now: string,
  appleEvents: ReadonlySet<string>,
  mappingDb: string | null,
  sourceWrite: boolean,
  domain: Domain,
): Promise<TaskbookSnapshot> {
  const rel = taskbookRel(domain);
  if (
    !mutation ||
    typeof mutation.operationId !== "string" ||
    !mutation.operationId.trim() ||
    typeof mutation.expectedEtag !== "string" ||
    !record(mutation.command)
  )
    throw new TaskbookDataError("Invalid mutation");
  const input: TaskbookMutation = JSON.parse(JSON.stringify(mutation));
  const payloadHash = hash(
    JSON.stringify(input.command, (_key, value) =>
      record(value)
        ? Object.fromEntries(
            Object.keys(value)
              .sort()
              .map((key) => [key, value[key]]),
          )
        : value,
    ),
  );
  let snapshot!: TaskbookSnapshot;
  try {
    await store.updateTextAsync(
      rel,
      async (current, exists) => {
        const text = exists ? current : null;
        const document = parse(text);
        if (Object.hasOwn(document.receipts, input.operationId)) {
          if (document.receipts[input.operationId].payloadHash !== payloadHash)
            throw new TaskbookConflictError(
              "Operation ID reused with different payload",
            );
          snapshot = { document, etag: hash(text) };
          return current;
        }
        if (hash(text) !== input.expectedEtag)
          throw new TaskbookConflictError();
        // Resolve inside the write lease; callers may add events not yet mapped.
        const excludedEvents = new Set([
          ...(mappingDb ? listEventPlanIds(mappingDb) : []),
          ...appleEvents,
        ]);
        if (
          typeof now !== "string" ||
          !/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/.test(now) ||
          !Number.isFinite(Date.parse(now))
        )
          throw new TaskbookDataError("Invalid completion clock");
        const command = input.command;
        const fields: Record<string, string[]> = {
          create: ["kind", "plan"],
          edit: ["kind", "id", "patch"],
          state: ["kind", "id", "state"],
          completeBranch: ["kind", "id"],
          reopenBranch: ["kind", "id"],
          schedule: ["kind", "changes"],
          claim: ["kind", "id", "schedule", "goal"],
          unclaim: ["kind", "id"],
          remove: ["kind", "id"],
          order: ["kind", "order"],
          reorder: ["kind", "plans"],
        };
        if (
          !Object.hasOwn(fields, command.kind) ||
          Object.keys(command).some((k) => !fields[command.kind].includes(k))
        )
          throw new TaskbookDataError("Unsupported command fields");
        const find = (id: string) => {
          const plan = document.plans.find((p) => p.id === id);
          if (!plan) throw new TaskbookDataError("Unknown freeform plan ID");
          // 事件完成状态仅存在本地(见 lib/caldav/sync.ts 对账):state 放行,其余写操作仍只读。
          if ((plan.importedEvent || excludedEvents.has(id)) && command.kind !== "state" && (!sourceWrite || !["edit", "remove"].includes(command.kind)))
            throw new TaskbookDataError("Imported event is read-only");
          return plan;
        };
        const before = new Map(document.plans.map(p => [p.id, JSON.stringify(p)]));
        const contributionsBefore = new Map(eligibleTaskContributions(document.plans, excludedEvents).map(fact => [fact.id, JSON.stringify(fact)]));
        const bind = async (plan: TaskPlan) => {
          delete plan.contribution;
          if (!plan.goal || plan.goal.disconnected || plan.parentId !== null || plan.inPool || plan.importedEvent || excludedEvents.has(plan.id)) return;
          const goal = await readGoal(store, plan.goal.rel);
          if (!goal || goal.taskbookGoalId !== plan.goal.id) throw new TaskbookConflictError("Goal identity changed");
          const source = parseMetricSource(goal.metric?.source ?? "");
          if (source.kind === "event" || source.kind === "quantity" && source.terms.length === 1)
            plan.contribution = { source: goal.metric!.source };
        };
        const setState = (plan: TaskPlan, state: TaskState) => {
          if (!["todo", "done"].includes(state))
            throw new TaskbookDataError("Invalid state");
          if (plan.state === state) return;
          plan.state = state;
          if (state === "done") plan.completedAt = now;
          else delete plan.completedAt;
        };
        if (command.kind === "create") {
          if (Object.values(document.receipts).some(r => r.command?.kind === "remove" && r.command.id === command.plan.id))
            throw new TaskbookConflictError("Task identity has been retired");
          validatePlans([...document.plans, command.plan]);
          const plan = { ...command.plan };
          delete plan.importedEvent;
          if (excludedEvents.has(plan.id)) plan.importedEvent = true;
          await bind(plan);
          if (plan.state === "done") plan.completedAt = now;
          else delete plan.completedAt;
          document.plans.push(plan);
        } else if (command.kind === "edit") {
          const plan = find(command.id);
          if (
            !record(command.patch) ||
            Object.keys(command.patch).some(
              (k) => !["title", "notes", "schedule", "ddl", "amount", "quantityDate", "goal"].includes(k),
            )
          )
            throw new TaskbookDataError("Invalid edit fields");
          Object.assign(plan, command.patch);
          if (command.patch.schedule?.precision === "none") delete plan.ddl;
          if (command.patch.goal !== undefined) await bind(plan);
        } else if (command.kind === "state") {
          const plan = find(command.id);
          if (
            document.plans.some((p) => p.parentId === plan.id)
          )
            throw new TaskbookConflictError(
              "Parent state is derived; use explicit completeBranch",
            );
          setState(plan, command.state);
        } else if (command.kind === "completeBranch" || command.kind === "reopenBranch") {
          find(command.id);
          for (const plan of eligibleLeafPlans(document.plans, excludedEvents, command.id))
            setState(plan, command.kind === "completeBranch" ? "done" : "todo");
        } else if (command.kind === "schedule") {
          if (!Array.isArray(command.changes) || !command.changes.length)
            throw new TaskbookDataError("Schedule changes required");
          const ids = new Set<string>();
          for (const change of command.changes) {
            if (
              !record(change) ||
              Object.keys(change).some(
                (k) => !["id", "schedule"].includes(k),
              ) ||
              ids.has(change.id)
            )
              throw new TaskbookDataError(
                "Invalid or duplicate schedule change",
              );
            ids.add(change.id);
            const plan = find(change.id);
            if (
              change.schedule.precision === "day" &&
              plan.schedule.precision !== "day"
            )
              throw new TaskbookDataError(
                "Use the editor to explicitly change schedule precision",
              );
            plan.schedule = change.schedule;
            if (change.schedule.precision === "none") delete plan.ddl;
          }
        } else if (command.kind === "claim") {
          const plan = find(command.id);
          if (!plan.inPool) throw new TaskbookDataError("Plan is not in the pool");
          plan.schedule = command.schedule;
          plan.goal = command.goal;
          delete plan.inPool;
          plan.fromPool = true;
          await bind(plan);
        } else if (command.kind === "unclaim") {
          const plan = find(command.id);
          if (plan.parentId !== null)
            throw new TaskbookDataError("Only top-level plans can return to the pool");
          if (document.plans.some((p) => p.parentId === plan.id))
            throw new TaskbookDataError("A plan with children cannot return to the pool");
          plan.schedule = { precision: "none" };
          delete plan.ddl;
          plan.inPool = true;
          delete plan.fromPool;
        } else if (command.kind === "remove") {
          const plan = find(command.id);
          if (document.plans.some((p) => p.parentId === plan.id))
            throw new TaskbookDataError(
              "A plan with children cannot be removed",
            );
          document.plans = document.plans.filter((p) => p.id !== plan.id);
        } else if (command.kind === "order") {
          validateOrder(command.order);
          document.order = {
            ...document.order,
            ...command.order,
            goals: Object.fromEntries(
              Object.entries(command.order.goals).map(([key, value]) => [
                key,
                {
                  ...(Object.hasOwn(document.order.goals, key)
                    ? document.order.goals[key]
                    : {}),
                  ...value,
                },
              ]),
            ),
          };
        } else if (command.kind === "reorder") {
          // 一次性替换整棵计划树（顺序 + parentId）；内容字段逐一对齐防篡改。
          if (!Array.isArray(command.plans) || command.plans.length !== document.plans.length)
            throw new TaskbookDataError("Reorder must cover every plan exactly once");
          const beforeById = new Map(document.plans.map(p => [p.id, p]));
          const seen = new Set<string>();
          const next: TaskPlan[] = [];
          for (const raw of command.plans) {
            if (!record(raw) || seen.has(raw.id)) throw new TaskbookDataError("Invalid or duplicate plan in reorder");
            seen.add(raw.id);
            const prev = beforeById.get(raw.id);
            if (!prev) throw new TaskbookDataError("Reorder cannot introduce new plans");
            const structuralOnly: TaskPlan = {
              ...prev,
              parentId: raw.parentId === null || typeof raw.parentId === "string" ? raw.parentId : prev.parentId,
            };
            next.push(structuralOnly);
          }
          // 换父时把子树整体搬到新父的目标下，保持 same-goal 约束。
          const byId = new Map(next.map(p => [p.id, p]));
          const goalOf = (p: TaskPlan): GoalRef | null => {
            let current: TaskPlan | undefined = p;
            const path = new Set<string>();
            while (current) {
              if (path.has(current.id)) return p.goal;
              path.add(current.id);
              if (current.parentId === null) return current.goal;
              current = byId.get(current.parentId);
            }
            return p.goal;
          };
          for (const p of next) {
            if (p.parentId !== null && beforeById.get(p.id)!.parentId !== p.parentId)
              p.goal = goalOf(p);
          }
          document.plans = next;
        }
        validatePlans(document.plans);
        if (["create", "state", "completeBranch", "reopenBranch", "remove", "reorder"].includes(command.kind))
          document.plans = rollupPlans(document.plans, now, excludedEvents);
        validatePlans(document.plans);
        // Read ownership/source evidence within the same write queue as the commit.
        const contributionsAfter = new Map(eligibleTaskContributions(document.plans, excludedEvents).map(fact => [fact.id, JSON.stringify(fact)]));
        const removed = [...before.values()].map(raw => JSON.parse(raw) as TaskPlan).filter(p => !document.plans.some(next => next.id === p.id));
        for (const plan of [...document.plans, ...removed]) {
          const previous = before.get(plan.id) ? JSON.parse(before.get(plan.id)!) as TaskPlan : undefined;
          if (plan.amount !== undefined && plan.amount !== previous?.amount || plan.quantityDate !== undefined && before.get(plan.id) !== JSON.stringify(plan)) {
            const owner = plan.goal && await readGoal(store, plan.goal.rel);
            const metric = parseMetricSource(owner?.metric?.source ?? "");
            if (metric.kind !== "quantity" || metric.terms.length !== 1)
              throw new TaskbookDataError("Amounts are only supported for quantity tasks");
            if (plan.quantityDate !== undefined && (plan.parentId !== null || !owner || plan.quantityDate < goalPeriod(owner).start || plan.quantityDate > goalPeriod(owner).end || plan.quantityDate > now.slice(0, 10)))
              throw new TaskbookDataError("数量归属日期须在目标周期内，且不能晚于今天");
          }
          // Descendant changes can add/remove a root fact without changing the root JSON.
          const contributionChanged = contributionsBefore.get(`task:${plan.id}`) !== contributionsAfter.get(`task:${plan.id}`);
          if (!plan.contribution || !contributionChanged && !removed.includes(plan) && before.get(plan.id) === JSON.stringify(plan)) continue;
          const goal = plan.goal && await readGoal(store, plan.goal.rel);
          if (!goal || goal.taskbookGoalId !== plan.goal?.id || goal.metric?.source !== plan.contribution.source)
            throw new TaskbookConflictError("Contribution goal/source changed");
          const source = parseMetricSource(plan.contribution.source);
          if (source.kind !== "quantity") continue;
          if (plan.amount === undefined) throw new TaskbookDataError("Quantity root requires an amount at creation and edit");
          const quantity = (await readQuantityDefs(store)).find(q => q.id === source.terms[0].name);
          const { goals, parseErrors } = await listGoals(store);
          if (!quantity || parseErrors.length || quantity.goalId && quantity.goalId !== goal.taskbookGoalId || quantity.goalRel && quantity.goalRel !== goal.rel || goals.some(g => g.rel !== goal.rel && [g.metric?.source ?? "", ...(g.sources ?? [])].some(s => { const p = parseMetricSource(s); return p.kind === "quantity" && p.terms.some(t => t.name === quantity.id); })))
            throw new TaskbookConflictError("Conflicting quantity ownership");
          const old = before.get(plan.id) ? JSON.parse(before.get(plan.id)!) as TaskPlan : undefined;
          if (!contributionChanged && plan.state !== "done" && old?.state !== "done" && plan.amount === old?.amount) continue;
          const habits = await readHabitDefs(store);
          if (quantityValueLock({}, quantity, habits, "manual")) throw new TaskbookConflictError("Quantity is source-managed");
          for (const file of await store.listFiles("Daily")) {
            if (!/\d{4}-\d{2}-\d{2}\.md$/.test(file)) continue;
            const { data } = parseFrontmatter(await store.readFile(file));
            if (quantityValueLock(data, quantity, habits, "manual") || quantityEntries(data).some(r => r.quantity === quantity.id && r.effective !== false && quantityValueLock(data, quantity, habits, r.source)))
              throw new TaskbookConflictError("Quantity history is source-managed");
          }
        }
        Object.defineProperty(document.receipts, input.operationId, {
          value: { payloadHash, at: now, command: input.command },
          enumerable: true,
          configurable: true,
          writable: true,
        });
        const next = JSON.stringify(document, null, 2) + "\n";
        snapshot = { document, etag: hash(next) };
        return next;
      },
      {
        checked: true,
        backup:
          input.command.kind === "remove" ||
          input.command.kind === "completeBranch" ||
          input.command.kind === "reopenBranch" ||
          input.command.kind === "order" ||
          (input.command.kind === "schedule" &&
            Array.isArray(input.command.changes) &&
            input.command.changes.length > 1),
      },
    );
  } catch (err) {
    if (err instanceof VaultConflictError) throw new TaskbookConflictError();
    throw err;
  }
  return snapshot;
}
