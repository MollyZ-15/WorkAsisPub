import { createHash } from "node:crypto";
import { readHabitDefs, type HabitDefinition } from "../habits/definitions";
import { parseFrontmatter } from "../vault/frontmatter";
import type { VaultStore } from "../vault/store";
import { TaskbookConflictError, TaskbookDataError } from "../taskbook/types";
import { goalRel, listGoals, readGoal, upsertGoal, resolveHabitTarget, validateNewGoal, validateGoalHabitSources, validateGoalTaskSource, type GoalInput } from "./goals";
import { taskbookSetupRoot } from "../domain-data";
import type { Domain } from "../mode";
import { parseMetricSource } from "./metric-source";

export interface GoalSetupOptions {
  operationId: string;
  /**
   * 关联已有习惯:往目标 sources 追加 habit:<名>(spec §9 目标侧声明)。
   * conflict 字段仅为兼容在途 receipt 保留校验,语义已废弃——
   * 关联不再写习惯侧,不存在跨目标冲突。
   */
  habit?: { name: string; create?: Omit<HabitDefinition, "id">; conflict: "reject" | "replace" };
  body?: string;
  expectedBody?: string;
}
export interface GoalSetupResult {
  rel: string;
  habitName?: string;
  stage: "complete" | "habit-saved";
  error?: string;
}
const record = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
let pending: Promise<unknown> = Promise.resolve();

/** 目标已声明该 habit(主指标或贡献来源)时幂等跳过,否则追加到 sources。 */
function withHabitContribution(input: GoalInput, habitName: string): GoalInput {
  const metric = parseMetricSource(input.metric?.source ?? "");
  if (metric.kind === "habit" && metric.terms.some((t) => t.name === habitName)) return input;
  const source = `habit:${habitName}`;
  const sources = input.sources ?? [];
  if (sources.includes(source)) return input;
  return { ...input, sources: [...sources, source] };
}

/** Resumable association only. Inline definition creation requires the habit owner's replay contract. */
export function saveGoalSetup(store: VaultStore, setup: GoalSetupOptions & { input: GoalInput; editing: boolean }, domain: Domain = "life"): Promise<GoalSetupResult> {
  const run = pending.then(async (): Promise<GoalSetupResult> => {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(setup.operationId)) throw new TaskbookDataError("Setup operationId must be UUID");
    if (setup.habit?.create) throw new TaskbookConflictError("Inline habit creation replay contract is not available");
    if (setup.habit && (!setup.habit.name?.trim() || !["reject", "replace"].includes(setup.habit.conflict))) throw new TaskbookDataError("Invalid habit association");
    if (setup.body !== undefined && (typeof setup.body !== "string" || typeof setup.expectedBody !== "string")) throw new TaskbookDataError("Notes require body and expectedBody");
    const existing = setup.editing ? (await listGoals(store, domain)).goals.find(goal => goal.year === setup.input.year && goal.title === setup.input.title) : undefined;
    const rel = existing?.rel ?? goalRel(setup.input.year, setup.input.title);
    const payloadHash = createHash("sha256").update(JSON.stringify(setup, (_key, value) => record(value)
      ? Object.fromEntries(Object.keys(value).sort().map(k => [k, value[k]])) : value)).digest("hex");
    const receiptRel = `${taskbookSetupRoot(domain)}/${setup.operationId}.json`;
    if (await store.readTextIfExists(`${taskbookSetupRoot(domain)}/${setup.operationId}.deleted.json`) !== null) throw new TaskbookConflictError("Goal was deleted; setup replay cannot recreate it");
    const rawReceipt = await store.readTextIfExists(receiptRel);
    const receipt = rawReceipt === null ? null : JSON.parse(rawReceipt);
    if (receipt && (!record(receipt) || receipt.payloadHash !== payloadHash || receipt.rel !== rel || !["pending", "habit-saved", "complete"].includes(String(receipt.stage)))) throw new TaskbookConflictError("Setup payload or receipt conflict");
    if (receipt?.stage === "complete") return { rel, habitName: setup.habit?.name, stage: "complete" };
    const current = await readGoal(store, rel);
    const ownGoal = current && (parseFrontmatter(await store.readFile(rel)).data.taskbook_setup_operations as Record<string, unknown> | undefined)?.[setup.operationId] === payloadHash;
    if (!ownGoal && (setup.editing ? !current : !!current)) throw new TaskbookConflictError(setup.editing ? "Goal no longer exists" : "Goal already exists");
    // 关联写进目标 sources,与目标同一笔写入,无跨文件两阶段
    let input = setup.habit ? withHabitContribution(setup.input, setup.habit.name) : setup.input;
    if (input.mode !== "direction" && parseMetricSource(input.metric?.source ?? "").kind === "habit") input = resolveHabitTarget(input, await readHabitDefs(store));
    if (!current || current.taskbookPolicy === "v1") validateNewGoal(input);
    if (setup.body !== undefined && !ownGoal && (current?.body ?? "") !== setup.expectedBody) throw new TaskbookConflictError("Goal notes changed");
    // 预检:关联的习惯必须存在(habits.json 损坏则 fail-closed)
    if (setup.habit) {
      const defs = await readHabitDefs(store);
      if (!defs.some((d) => d.id === setup.habit!.name)) throw new TaskbookConflictError("Source habit no longer exists");
    }
    await validateGoalHabitSources(store, input, current);
    if (!ownGoal) await validateGoalTaskSource(store, input, current, domain);
    await store.updateText(receiptRel, raw => {
      if (raw && JSON.parse(raw).payloadHash !== payloadHash) throw new TaskbookConflictError("Setup payload conflict");
      return JSON.stringify({ rel, payloadHash, stage: "pending" }) + "\n";
    }, { checked: true });
    await upsertGoal(store, input, { create: !setup.editing, mustExist: setup.editing,
      operation: { id: setup.operationId, payloadHash }, body: setup.body, expectedBody: setup.expectedBody }, domain);
    await store.updateText(receiptRel, raw => {
      if (raw && JSON.parse(raw).payloadHash !== payloadHash) throw new TaskbookConflictError("Setup payload conflict");
      return JSON.stringify({ rel, payloadHash, stage: "complete" }) + "\n";
    }, { checked: true });
    return { rel, habitName: setup.habit?.name, stage: "complete" };
  });
  pending = run.catch(() => {});
  return run;
}
