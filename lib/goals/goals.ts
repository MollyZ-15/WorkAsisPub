import { createHash } from "node:crypto";
import { createEntityId, isEntityId } from "../identity";
import { parseFrontmatter, serializeFrontmatter } from "../vault/frontmatter";
import { VaultStore } from "../vault/store";
import { readTaskbook } from "../taskbook/store";
import { TaskbookConflictError, TaskbookDataError } from "../taskbook/types";
import { targetUnits } from "./target";
import { parseMetricSource } from "./metric-source";
import { readHabitDefs, upsertHabitDef, type HabitDefinition } from "../habits/definitions";
import { BbdcService } from "../bbdc/service";
import { tryAppDbPath } from "../env";
import { habitTarget } from "../habits/frequency";
import { isIconTint } from "@/components/ui/tints";
import { readQuantityDefs, upsertQuantityDef } from "../quantities/definitions";
import { goalsRoot, taskbookRel, taskbookSetupRoot } from "../domain-data";
import type { Domain } from "../mode";

/**
 * 目标读写层（Personal/Goals/<year>/<title>.md，一个目标一个文件）。
 *
 * frontmatter 应用字段：icon/category/priority/reward/status/start/end/
 * metric/progress（manual 百分比）/sources（贡献来源声明）。其余 frontmatter 键与正文（目标动机、
 * 备注等手写内容）原样保留——所有写入经 VaultStore.updateFrontmatter，
 * 只 patch 应用字段，body 一个字节不动。
 *
 * metric 只声明「进度从哪算」，不写重复数据；进度永远实时计算
 * （见 progress.ts），目标文件不存进度快照。
 */

export type GoalStatus = "active" | "done" | "archived";

/**
 * 进度来源声明：
 * - `habit:<习惯名>`：关联习惯打卡次数 ÷ target
 * - `library`：Personal/Library/ 中 status=done 的数量 ÷ target
 * - `quantity:<名称>`：每日笔记 quantities 累计 ÷ target
 * - `plans`：关联计划条目勾选比例（无 target）
 * - `manual`：手动百分比（frontmatter progress，0-100）
 */
export interface GoalMetric {
  source: string;
  target?: number;
}

export interface Goal {
  taskbookPolicy?: "v1";
  taskbookGoalId?: string;
  libraryProgressBinding?: string;
  /** vault 相对路径，如 Personal/Goals/2026/绘画10次.md */
  rel: string;
  /** 文件名 stem，即目标名（wiki 链接 [[title]] 与之对应） */
  title: string;
  /** 所在年份目录（周期默认该年 01-01 ~ 12-31） */
  year: number;
  icon?: string;
  iconTint?: string;
  category?: string;
  /** 星标 1-3（可选） */
  priority?: number;
  reward?: string;
  status: GoalStatus;
  /** 目标周期，YYYY-MM-DD；缺省为 year 全年 */
  start?: string;
  end?: string;
  metric?: GoalMetric;
  /** 目标模式：metric（默认，量化达标）或 direction（只累计事实，无达标线） */
  mode?: "metric" | "direction";
  /** manual 来源的手动百分比 0-100；其他来源不写此字段 */
  progress?: number;
  /**
   * 贡献来源声明列表（不参与进度 %，仅目标详情分块展示）。
   * 每项为 `habit:X` / `quantity:X` / `event:type`；多项同类型可用 " + " 连接
   * （如 `quantity:a + quantity:b`），经 parseMetricSource 校验。
   */
  sources?: string[];
  /** 正文（手写内容），读取时保留，写入时不经手 */
  body: string;
}

/** 新建/更新用的输入：无 rel/body（rel 由 year+title 推导，body 不动）。 */
export type GoalInput = Omit<Goal, "rel" | "body" | "taskbookPolicy" | "taskbookGoalId"> & { quantity?: { unit: string; allowNegative?: boolean; habitId?: string } };

const YEAR_DIR_RE = /^\d{4}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const STATUSES: readonly GoalStatus[] = ["active", "done", "archived"];

// Lifecycle spans taskbook + goal files. Serialize goal writers in this process,
// outside the vault queue, so no queued transform ever waits on another write.
let goalWrites: Promise<unknown> = Promise.resolve();
function goalWrite<T>(write: () => Promise<T>): Promise<T> {
  const next = goalWrites.then(write);
  goalWrites = next.catch(() => {});
  return next;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** Preserve ordinary paths; Windows-reserved punctuation/device names use a
 * readable, deterministic portable filename. The original title stays in YAML. */
function legacyGoalRel(year: number, title: string, domain: Domain): string {
  const safe = title.replace(/[\\/]/g, "").trim();
  if (safe === "") throw new Error(`非法的目标名: ${title}`);
  return `${goalsRoot(domain)}/${year}/${safe}.md`;
}
export function goalRel(year: number, title: string, domain: Domain = "life"): string {
  const legacy = legacyGoalRel(year, title, domain);
  const stem = title.replace(/[\\/]/g, "").trim();
  const reserved = /^(?:CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³])(?:\.|$)/i;
  if (!/[:*?"<>|\x00-\x1f\x7f]/.test(stem) && !reserved.test(stem)) return legacy;
  const readable = stem.replace(/[:*?"<>|\x00-\x1f\x7f]/g, "_").replace(/[. ]+$/g, "") || "goal";
  const hash = createHash("sha256").update(stem).digest("hex").slice(0, 16);
  return `${goalsRoot(domain)}/${year}/goal-${readable}-${hash}.md`;
}

/** Destructive operations must reject, not normalize, their identifiers. */
export function validateGoalIdentifier(year: number, title: string): void {
  if (!Number.isInteger(year) || year < 1000 || year > 9999) {
    throw new Error("year must be a four-digit year (1000-9999)");
  }
  if (!title || title !== title.trim() || /[\\/\x00-\x1f\x7f]/.test(title) || title === "." || title === "..") {
    throw new Error("Invalid goal title");
  }
}

export async function updateGoalStatus(
  store: VaultStore,
  year: number,
  title: string,
  status: "active" | "archived",
  domain: Domain = "life"
): Promise<boolean> {
  validateGoalIdentifier(year, title);
  if (status !== "active" && status !== "archived") throw new Error("Invalid goal status");
  if (!await goalWrite(async () => (await listGoals(store, domain)).goals.some(goal => goal.year === year && goal.title === title))) return false;
  const { withMilestones } = await import("../achievements/milestones");
  return withMilestones(store, () => goalWrite(async () => {
  try {
    const goal = (await listGoals(store, domain)).goals.find(goal => goal.year === year && goal.title === title);
    if (!goal) return false;
    await store.updateFrontmatter(goal.rel, (data) => {
      data.status = status;
    }, { mustExist: true });
    return true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw err;
  }
  }), undefined, true, async () => (await listGoals(store, domain)).goals.some(goal => goal.year === year && goal.title === title) ? undefined : false);
}

export async function updateGoalCategory(
  store: VaultStore,
  year: number,
  title: string,
  category: string,
  domain: Domain = "life"
): Promise<boolean> {
  validateGoalIdentifier(year, title);
  return goalWrite(async () => {
  try {
    const goal = (await listGoals(store, domain)).goals.find(goal => goal.year === year && goal.title === title);
    if (!goal) return false;
    await store.updateFrontmatter(goal.rel, (data) => {
      if (category === "") delete data.category;
      else data.category = category;
    }, { mustExist: true });
    return true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw err;
  }
  });
}

/** Rename only the display title; identity, path and references stay unchanged. */
export async function renameGoal(
  store: VaultStore,
  year: number,
  from: string,
  to: string,
  domain: Domain = "life"
): Promise<void> {
  validateGoalIdentifier(year, from);
  validateGoalIdentifier(year, to);
  if (from === to) return;
  return goalWrite(async () => {
  const { goals } = await listGoals(store, domain);
  const goal = goals.find(goal => goal.year === year && goal.title === from);
  if (!goal) throw new TaskbookConflictError("目标不存在");
  if (goals.some(other => other.year === year && other.title === to && other.taskbookGoalId !== goal.taskbookGoalId)) throw new TaskbookConflictError("同名目标已存在");
  await store.updateFrontmatter(goal.rel, data => { data.title = to; }, { mustExist: true });
  });
}

/** Only the goal document is removed; linked habits and history are untouched. */
export async function deleteGoal(store: VaultStore, year: number, title: string, domain: Domain = "life"): Promise<boolean> {
  validateGoalIdentifier(year, title);
  const { withMilestones } = await import("../achievements/milestones");
  return withMilestones(store, () => goalWrite(async () => {
   const goal = (await listGoals(store, domain)).goals.find(goal => goal.year === year && goal.title === title);
   if (!goal) return false;
   const rel = goal.rel;
  // Retain ownership after deletion, including path-only legacy definitions.
  const metric = parseMetricSource(goal.metric?.source ?? "");
  const ownerId = goal.taskbookGoalId ?? createEntityId("g");
  for (const quantity of await readQuantityDefs(store)) {
    if (quantity.goalId || quantity.goalRel !== rel && !(metric.kind === "quantity" && metric.terms.some(t => t.name === quantity.id))) continue;
    if (quantity.goalRel && quantity.goalRel !== rel) throw new TaskbookConflictError("Quantity belongs to another goal owner");
    await upsertQuantityDef(store, { ...quantity, goalRel: rel, goalId: ownerId });
  }
  const operations = parseFrontmatter(await store.readFile(rel)).data.taskbook_setup_operations;
  if (operations !== undefined && !isRecord(operations)) throw new TaskbookDataError("Invalid setup receipts");
  // Persist before deletion, under the same lifecycle lock as setup's goal write.
  for (const id of Object.keys(operations ?? {})) {
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new TaskbookDataError("Invalid setup operation identity");
    await store.updateText(`${taskbookSetupRoot(domain)}/${id}.deleted.json`, () => JSON.stringify({ rel }) + "\n", { checked: true });
  }
  // Disconnect first. A failed delete intentionally retains a goal with disconnected
  // plans; retry resumes safely. No rollback can reconnect another writer's work.
  const taskbook = taskbookRel(domain);
  const before = await store.readTextIfExists(taskbook);
  if (before !== null) {
    const { document } = await readTaskbook(store, domain);
    const matching = document.plans.filter(p => p.goal?.rel === rel && !p.goal.disconnected &&
      p.goal.id === goal.taskbookGoalId);
    if (matching.length) {
      for (const plan of matching) {
        plan.goal = { ...plan.goal!, disconnected: true };
        delete plan.contribution;
      }
      await store.updateText(taskbook, () => JSON.stringify(document, null, 2) + "\n", { expectedText: before, backup: true });
    }
  }
  return store.deleteFile(rel);
  }), undefined, "delete-goal");
}

/** 目标周期：显式 start/end 优先，缺省取 year 全年。 */
export function goalPeriod(goal: Pick<Goal, "year" | "start" | "end">): {
  start: string;
  end: string;
} {
  return {
    start: goal.start ?? `${goal.year}-01-01`,
    end: goal.end ?? `${goal.year}-12-31`,
  };
}

function parseMetric(raw: unknown): GoalMetric | undefined {
  if (!isRecord(raw) || typeof raw.source !== "string" || raw.source === "") {
    return undefined;
  }
  const target = raw.target;
  return {
    source: raw.source,
    ...(typeof target === "number" && Number.isFinite(target)
      ? { target }
      : {}),
  };
}

/** 解析一篇目标文件；frontmatter 损坏时抛 FrontmatterError（由调用方容错）。 */
export function parseGoal(rel: string, raw: string): Goal {
  const m = /(?:^|\/)(\d{4})\/([^/]+)\.md$/.exec(rel);
  if (!m) throw new Error(`非法的目标文件路径: ${rel}`);
  const { data, body } = parseFrontmatter(raw);
  if (data.taskbook_policy !== undefined && data.taskbook_policy !== "v1") {
    throw new TaskbookDataError(`Unsupported taskbook policy: ${String(data.taskbook_policy)}`);
  }
  if (data.taskbook_policy === "v1" && (typeof data.taskbook_goal_id !== "string" ||
      !isEntityId(data.taskbook_goal_id, "g"))) {
    throw new TaskbookDataError("Invalid taskbook goal identity");
  }
  const sources = parseSources(data.sources);

  const status: GoalStatus = STATUSES.includes(data.status as GoalStatus)
    ? (data.status as GoalStatus)
    : "active";
  const dateField = (v: unknown): string | undefined =>
    typeof v === "string" && DATE_RE.test(v) ? v : undefined;

  return {
    rel,
    ...(data.taskbook_policy === "v1" ? { taskbookPolicy: "v1" as const } : {}),
    ...(isEntityId(data.taskbook_goal_id, "g") ? { taskbookGoalId: data.taskbook_goal_id as string } : {}),
    ...(isEntityId(data.library_progress_binding, "g") ? { libraryProgressBinding: data.library_progress_binding as string } : {}),
    year: Number(m[1]),
    title: typeof data.title === "string" ? data.title : m[2],
    ...(typeof data.icon === "string" ? { icon: data.icon } : {}),
    ...(isIconTint(data.iconTint) ? { iconTint: data.iconTint } : {}),
    ...(typeof data.category === "string" ? { category: data.category } : {}),
    ...(typeof data.priority === "number" ? { priority: data.priority } : {}),
    ...(typeof data.reward === "string" ? { reward: data.reward } : {}),
    status,
    ...(dateField(data.start) ? { start: dateField(data.start) } : {}),
    ...(dateField(data.end) ? { end: dateField(data.end) } : {}),
    ...(parseMetric(data.metric) ? { metric: parseMetric(data.metric) } : {}),
    ...(data.mode === "direction" || data.mode === "metric"
      ? { mode: data.mode as "metric" | "direction" }
      : {}),
    ...(typeof data.progress === "number" && Number.isFinite(data.progress)
      ? { progress: data.progress }
      : {}),
    ...(sources ? { sources } : {}),
    body,
  };
}

const SOURCE_KINDS: ReadonlySet<string> = new Set(["habit", "quantity", "event"]);

/** 单个 sources 项是否合法：字符串且 parseMetricSource 归到 habit/quantity/event。 */
function isValidSourceItem(item: unknown): item is string {
  return typeof item === "string" && SOURCE_KINDS.has(parseMetricSource(item).kind);
}

/** sources 解析（读取容错）：非数组、空数组或含非法项一律视为没有。 */
function parseSources(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  if (!raw.every(isValidSourceItem)) return undefined;
  return raw;
}

export interface ListGoalsResult {
  goals: Goal[];
  /** frontmatter 解析失败的文件（spec 3.6：标记"需人工处理"，不阻塞其他文件） */
  parseErrors: Array<{ rel: string; message: string }>;
}

export function resolveHabitTarget<T extends GoalInput>(goal: T, definitions: HabitDefinition[]): T {
  if (goal.mode === "direction" || !goal.metric) return goal;
  const source = parseMetricSource(goal.metric.source);
  if (source.kind !== "habit") return goal;
  const period = goalPeriod(goal);
  let target = 0;
  for (const term of source.terms) {
    const def = definitions.find(def => def.id === term.name);
    if (!def || def.deleted) return goal;
    const count = habitTarget(def, period.start, period.end);
    if (count === null) return goal;
    target += count;
  }
  return { ...goal, metric: { ...goal.metric, target } };
}

/** 列出全部年份目录下的目标；单篇损坏不阻塞整体。 */
export async function listGoals(store: VaultStore, domain: Domain = "life"): Promise<ListGoalsResult> {
  const root = goalsRoot(domain);
  const years = (await store.listDir(root)).filter((d) =>
    YEAR_DIR_RE.test(d)
  );
  const goals: Goal[] = [];
  const parseErrors: ListGoalsResult["parseErrors"] = [];
  for (const year of years) {
    const dir = `${root}/${year}`;
    for (const file of await store.listDir(dir)) {
      if (!file.endsWith(".md")) continue;
      const rel = `${dir}/${file}`;
      try {
        goals.push(parseGoal(rel, await store.readFile(rel)));
      } catch (err) {
        parseErrors.push({
          rel,
          message: err instanceof Error ? err.message : String(err),
        });
      }
    }
  }
  goals.sort((a, b) => (a.rel < b.rel ? -1 : 1));
  if (goals.some(goal => goal.mode !== "direction" && parseMetricSource(goal.metric?.source ?? "").kind === "habit")) {
    const definitions = await readHabitDefs(store);
    for (let i = 0; i < goals.length; i++) goals[i] = resolveHabitTarget(goals[i], definitions);
  }
  return { goals, parseErrors };
}

export async function readGoal(
  store: VaultStore,
  rel: string
): Promise<Goal | null> {
  const raw = await store.readTextIfExists(rel);
  if (raw === null) return null;
  if (raw.trim() === "") throw new TaskbookDataError("Empty goal document");
  const goal = parseGoal(rel, raw);
  return goal.mode !== "direction" && parseMetricSource(goal.metric?.source ?? "").kind === "habit"
    ? resolveHabitTarget(goal, await readHabitDefs(store)) : goal;
}

export async function validateGoalTaskSource(store: VaultStore, goal: GoalInput, previous: Goal | null, domain: Domain = "life"): Promise<void> {
  if (!previous) return;
  const source = goal.metric?.source === "quantity:new" && goal.quantity && parseMetricSource(previous.metric?.source ?? "").kind === "quantity"
    ? previous.metric?.source : goal.metric?.source;
  if (source === previous.metric?.source) return;
  const { document } = await readTaskbook(store, domain);
  if (document.plans.some(p => p.parentId === null && p.contribution && !p.goal?.disconnected &&
    p.goal?.rel === previous.rel && p.goal.id === previous.taskbookGoalId)) {
    throw new TaskbookConflictError("Cannot change goal source while tasks are bound to it");
  }
}

export async function validateGoalHabitSources(store: VaultStore, goal: GoalInput, previous: Goal | null): Promise<void> {
  const habitSources = (input: Pick<GoalInput, "metric" | "sources">) =>
    [input.metric?.source ?? "", ...(input.sources ?? [])].flatMap(source => {
      if (typeof source !== "string") throw new TaskbookDataError("Invalid goal source");
      const parsed = parseMetricSource(source);
      return parsed.kind === "habit" ? parsed.terms.map(term => term.name) : [];
    });
  const retained = new Set(previous ? habitSources(previous) : []);
  const added = habitSources(goal).filter(id => !retained.has(id));
  if (!added.length) return;
  const defs = await readHabitDefs(store);
  if (added.some(id => defs.some(def => def.id === id && def.deleted))) {
    throw new TaskbookConflictError("Deleted habit is unavailable for a new goal source");
  }
}

/**
 * 新建或更新目标（按 year+title 定位文件）：只写应用字段——
 * 传入的字段覆盖，undefined 的字段从 frontmatter 移除（保持文件干净），
 * 未知 frontmatter 键与正文手写内容原样保留。
 * 返回目标文件的 rel 路径。
 */
export async function upsertGoal(
  store: VaultStore,
  goal: GoalInput,
  options: { create?: boolean; mustExist?: boolean; operation?: { id: string; payloadHash: string }; body?: string; expectedBody?: string } = {},
  domain: Domain = "life"
): Promise<string> {
  const canonical = goalRel(goal.year, goal.title, domain);
  // Existing Unix vaults may contain legacy non-portable names. Never move or
  // duplicate those files implicitly; preserve their established identity.
  const portableAlias = canonical !== legacyGoalRel(goal.year, goal.title, domain);
  const existingGoal = options.mustExist || portableAlias ? (await listGoals(store, domain)).goals.find(item => item.year === goal.year && item.title === goal.title) : undefined;
  const rel = existingGoal?.rel ?? canonical;
  const validateSource = async (): Promise<undefined> => {
    const raw = await store.readTextIfExists(rel);
    if (raw === null) return;
    const receipts = parseFrontmatter(raw).data.taskbook_setup_operations;
    // A saved operation remains replayable after later source edits.
    if (options.operation && isRecord(receipts) && receipts[options.operation.id] === options.operation.payloadHash) return;
    await validateGoalTaskSource(store, goal, parseGoal(rel, raw), domain);
  };
  const { withMilestones } = await import("../achievements/milestones");
  const write = () => goalWrite(async () => {
  await validateSource();
  let linkedHabit: HabitDefinition | undefined;
  let linkedQuantity: string | undefined;
  let quantityGoalId: string | undefined;
  if (options.operation && await store.readTextIfExists(`${taskbookSetupRoot(domain)}/${options.operation.id}.deleted.json`) !== null) {
    throw new TaskbookConflictError("Goal was deleted; setup replay cannot recreate it");
  }
  const quantitySource = goal.metric?.source === "quantity:new" && goal.quantity
    ? { kind: "quantity" as const, terms: [{ name: "new" }] } : parseMetricSource(goal.metric?.source ?? "");
  for (const source of goal.sources ?? []) {
    if (!isValidSourceItem(source)) throw new TaskbookDataError(`Invalid goal source: ${String(source)}`);
    const parsed = parseMetricSource(source);
    if (parsed.kind !== "quantity") continue;
    const definitions = await readQuantityDefs(store);
    const { goals } = await listGoals(store);
    const owner = goals.find(g => g.rel === rel);
    if (parsed.terms.some(term => definitions.some(q => q.id === term.name && (q.goalRel && (q.goalRel !== rel || !owner) || q.goalId && q.goalId !== owner?.taskbookGoalId)) || goals.some(g => g.rel !== rel && g.metric?.source === `quantity:${term.name}`))) throw new TaskbookConflictError("Quantity belongs to another goal owner");
  }
  if (quantitySource.kind === "quantity") {
    if (quantitySource.terms.length !== 1) throw new TaskbookConflictError("Quantity goals require a single owned quantity");
    const before = await readGoal(store, rel);
    if (options.mustExist && !before) throw new TaskbookConflictError("Goal no longer exists");
    if (before && options.operation) {
      const receipts = parseFrontmatter(await store.readFile(rel)).data.taskbook_setup_operations;
      if (isRecord(receipts) && Object.hasOwn(receipts, options.operation.id)) {
        if (receipts[options.operation.id] !== options.operation.payloadHash) throw new TaskbookConflictError("Setup payload conflict");
        if (goal.quantity?.habitId) {
          const source = parseMetricSource(before.metric?.source ?? "");
          const habit = (await readHabitDefs(store)).find(h => h.id === goal.quantity!.habitId);
          if (!habit || habit.deleted || source.kind !== "quantity") throw new TaskbookConflictError("Quantity habit association changed");
          if (!habit.quantity) await upsertHabitDef(store, { id: habit.id, name: habit.name, quantity: source.terms[0].name }, { mustExist: true, expected: { quantity: null } });
          else if (habit.quantity !== source.terms[0].name) throw new TaskbookConflictError("Habit quantity association changed");
        }
        return rel;
      }
    }
    if (options.create && before && !options.operation) throw new TaskbookConflictError("Goal already exists");
    if (options.create || before?.taskbookPolicy === "v1") validateNewGoal(goal);
    await validateGoalHabitSources(store, goal, before);
    if (options.body !== undefined && (before?.body ?? "") !== options.expectedBody) throw new TaskbookConflictError("Goal notes changed; reload before saving");
    const { goals, parseErrors } = await listGoals(store, domain);
    if (parseErrors.length) throw new TaskbookDataError("Cannot establish quantity ownership with invalid goals");
    const defs = await readQuantityDefs(store);
    const requested = quantitySource.terms[0].name;
    const previousSource = parseMetricSource(before?.metric?.source ?? "");
    let id = requested === "new" && previousSource.kind === "quantity" ? previousSource.terms[0].name : requested;
    if (goal.quantity?.habitId !== undefined) {
      if (!isEntityId(goal.quantity.habitId, "h")) throw new TaskbookDataError("Invalid quantity habit ID");
      linkedHabit = (await readHabitDefs(store)).find(h => h.id === goal.quantity!.habitId && !h.deleted && !h.archived);
      if (!linkedHabit) throw new TaskbookConflictError("Selected habit is unavailable");
      const appDb = tryAppDbPath();
      const binding = appDb ? new BbdcService(appDb, store.rootPath, "").status().binding : null;
      const bound = binding?.habit === linkedHabit.id ? binding.quantity : undefined;
      if (bound && linkedHabit.quantity && bound !== linkedHabit.quantity) throw new TaskbookConflictError("Habit and BBDC quantity bindings conflict");
      const retained = bound ?? linkedHabit.quantity;
      if (retained && id !== "new" && retained !== id) throw new TaskbookConflictError("Habit already belongs to another quantity");
      if (retained) id = retained;
    }
    // Paths are reusable; only a receipt identifies a pending creation attempt.
    let quantity = id === "new" ? defs.find(q => q.goalRel === rel && options.operation && q.creationOperation?.id === options.operation.id) : defs.find(q => q.id === id);
    const ownAttempt = quantity?.creationOperation && options.operation && quantity.creationOperation.id === options.operation.id;
    if (ownAttempt && quantity!.creationOperation!.payloadHash !== options.operation!.payloadHash) throw new TaskbookConflictError("Quantity creation payload conflict");
    if (quantity && (quantity.goalId ? quantity.goalId !== before?.taskbookGoalId && !ownAttempt : quantity.goalRel && !before && !ownAttempt)) throw new TaskbookConflictError("Quantity belongs to another goal entity owner");
    if (quantity && (quantity.goalRel && quantity.goalRel !== rel || goals.some(other => other.rel !== rel && [other.metric?.source ?? "", ...(other.sources ?? [])].some(source => {
      const parsed = parseMetricSource(source); return parsed.kind === "quantity" && parsed.terms.some(t => t.name === quantity!.id);
    })))) throw new TaskbookConflictError("Quantity belongs to another goal owner");
    if (!quantity && id !== "new") throw new TaskbookConflictError("Quantity does not exist");
    if (goal.quantity && (typeof goal.quantity.unit !== "string" || !goal.quantity.unit.trim() || goal.quantity.allowNegative !== undefined && typeof goal.quantity.allowNegative !== "boolean")) throw new TaskbookDataError("Invalid quantity configuration");
    if (!quantity && !goal.quantity) throw new TaskbookDataError("Quantity unit is required");
    if (linkedHabit && quantity?.unit && goal.quantity?.unit.trim() !== quantity.unit) throw new TaskbookConflictError("Existing quantity unit differs; preserve its unit and history");
    await validateGoalTaskSource(store, { ...goal, metric: { ...goal.metric!, source: `quantity:${id}` } }, before, domain);
    quantityGoalId = before?.taskbookGoalId ?? (ownAttempt ? quantity?.goalId : undefined) ?? createEntityId("g");
    quantity = await upsertQuantityDef(store, { ...(quantity ?? { name: `${rel}#${quantityGoalId}` }), goalRel: rel, goalId: quantityGoalId,
      ...(!before && options.operation ? { creationOperation: options.operation } : {}),
      ...(goal.quantity ? { unit: goal.quantity.unit.trim(), allowNegative: goal.quantity.allowNegative ?? false } : {}) });
    goal = { ...goal, metric: { ...goal.metric!, source: `quantity:${quantity.id}` } };
    if (linkedHabit) {
      linkedQuantity = quantity.id;
      goal = { ...goal, sources: [...new Set([...(goal.sources ?? []), `habit:${linkedHabit.id}`])] };
    }
  }
  if (options.create && options.operation) {
    const intentRel = `${taskbookSetupRoot(domain)}/${options.operation.id}.creation.json`;
    const intent = JSON.stringify({ rel, payloadHash: options.operation.payloadHash }) + "\n";
    const existingIntent = await store.readTextIfExists(intentRel);
    if (existingIntent !== null) {
      if (existingIntent !== intent) throw new TaskbookConflictError("Creation intent conflict");
      if (await store.readTextIfExists(rel) === null) throw new TaskbookConflictError("Previous creation has no remaining goal; review before starting a new setup operation");
    } else {
      await store.updateText(intentRel, raw => {
        if (raw && raw !== intent) throw new TaskbookConflictError("Creation intent conflict");
        return intent;
      }, { checked: true });
    }
  }
  await store.updateTextAsync(rel, async (raw, exists) => {
    const { data: d, body } = parseFrontmatter(raw);
    if (options.operation) {
      const receipts = d.taskbook_setup_operations ?? {};
      if (!isRecord(receipts)) throw new TaskbookDataError("Invalid setup receipts");
      if (Object.hasOwn(receipts, options.operation.id)) {
        if (receipts[options.operation.id] !== options.operation.payloadHash) throw new TaskbookConflictError("Setup payload conflict");
        return raw;
      }
      d.taskbook_setup_operations = { ...receipts, [options.operation.id]: options.operation.payloadHash };
    }
    if (options.create && exists) throw new TaskbookConflictError("Goal already exists");
    if (options.mustExist && !exists) throw new TaskbookConflictError("Goal no longer exists");
    if (goal.mode !== "direction" && parseMetricSource(goal.metric?.source ?? "").kind === "habit") {
      goal = resolveHabitTarget(goal, await readHabitDefs(store));
    }
    await validateGoalHabitSources(store, goal, exists ? parseGoal(rel, raw) : null);
    if (options.create) {
      d.taskbook_policy = "v1";
      d.taskbook_goal_id = quantityGoalId ?? createEntityId("g");
      d.title = goal.title;
    }
    if (!exists && portableAlias) d.title = goal.title;
    if (quantityGoalId && d.taskbook_goal_id === undefined) d.taskbook_goal_id = quantityGoalId;
    if (d.taskbook_goal_id === undefined && d.achievement_goal_id === undefined) d.achievement_goal_id = createEntityId("g");
    if (d.taskbook_policy !== undefined) {
      if (d.taskbook_policy !== "v1") throw new TaskbookDataError("Unsupported taskbook policy");
      validateNewGoal(goal);
    }
    const set = (key: string, value: unknown): void => {
      if (value === undefined) delete d[key];
      else d[key] = value;
    };
    // 写入路径严格：逐项校验，单项非法即抛
    if (goal.sources !== undefined) {
      for (const item of goal.sources) {
        if (!isValidSourceItem(item)) {
          throw new TaskbookDataError(`Invalid goal source: ${String(item)}`);
        }
      }
    }
    set("sources", goal.sources);
    set("icon", goal.icon);
    if (goal.iconTint !== undefined) {
      if (!isIconTint(goal.iconTint)) throw new TaskbookDataError("Invalid iconTint");
      set("iconTint", goal.iconTint);
    }
    set("category", goal.category);
    set("priority", goal.priority);
    set("reward", goal.reward);
    d.status = goal.status;
    set("start", goal.start);
    set("end", goal.end);
    const previousMetric = parseMetric(d.metric);
    if (previousMetric?.source !== goal.metric?.source || previousMetric?.target !== goal.metric?.target) set(
      "metric",
      goal.metric
        ? {
            source: goal.metric.source,
            ...(goal.metric.target !== undefined
              ? { target: goal.metric.target }
              : {}),
          }
        : undefined
    );
    // mode 缺省即 metric，只有 direction 落盘；模式切换不动 target
    set("mode", goal.mode === "direction" ? "direction" : undefined);
    // progress 仅 manual 来源有意义；切换来源时清掉，避免残留误导
    set(
      "progress",
      goal.metric?.source === "manual" ? (goal.progress ?? 0) : undefined
    );
    if (options.body !== undefined && body !== options.expectedBody) throw new TaskbookConflictError("Goal notes changed; reload before saving");
    // 新建时给正文一个以目标名（中文标题）开头的 H1，避免 Obsidian 里只看到 id。
    const nextBody = options.body ?? (!exists ? `# ${goal.title}\n\n` : body);
    return serializeFrontmatter(d, nextBody);
  }, { checked: true });
  if (linkedHabit && linkedQuantity && linkedHabit.quantity !== linkedQuantity) {
    await upsertHabitDef(store, { id: linkedHabit.id, name: linkedHabit.name, quantity: linkedQuantity },
      { mustExist: true, expected: { quantity: linkedHabit.quantity ?? null } });
  }
  return rel;
  });
  return withMilestones(store, write, undefined, goal.metric?.source !== "manual", validateSource);
}

export function validateNewGoal(goal: GoalInput): void {
  validateGoalIdentifier(goal.year, goal.title);
  const { start, end } = goalPeriod(goal);
  const valid = (date: string) => /^\d{4}-\d{2}-\d{2}$/.test(date) &&
    Number.isFinite(Date.parse(date)) && new Date(date).toISOString().slice(0, 10) === date;
  if (!valid(start) || !valid(end) || start > end) throw new Error("Invalid goal period (nonexistent date or start after end)");
  const sourceKind = goal.metric?.source === "quantity:new" && goal.quantity ? "quantity" : parseMetricSource(goal.metric?.source ?? "").kind;
  if ((sourceKind === "habit" || sourceKind === "quantity") && goal.metric?.target !== undefined) {
    if (targetUnits(goal.metric.target, goal.metric.source === "quantity:new" ? "quantity:q_validate" : goal.metric.source) < (sourceKind === "habit" ? 0 : 1)) throw new Error("Invalid target");
  }
}

export async function createGoal(store: VaultStore, goal: GoalInput, domain: Domain = "life"): Promise<string> {
  validateNewGoal(goal);
  return upsertGoal(store, goal, { create: true }, domain);
}

export async function updateGoalBody(store: VaultStore, rel: string, body: string, expectedBody: string): Promise<void> {
  await goalWrite(() => store.updateText(rel, (raw, exists) => {
    if (!exists) throw new TaskbookConflictError("Goal no longer exists");
    parseGoal(rel, raw);
    const parsed = parseFrontmatter(raw);
    if (parsed.body !== expectedBody) throw new TaskbookConflictError("Goal notes changed");
    return serializeFrontmatter(parsed.data, body);
  }, { checked: true }));
}
