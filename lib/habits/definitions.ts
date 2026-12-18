import { VaultStore } from "@/lib/vault/store";
import { withMilestones } from "../achievements/milestones";
import { isIconTint } from "@/components/ui/tints";
import { createHash } from "node:crypto";
import { parseHabitFrequency, validateHabitSchedule, type HabitFreq } from "./frequency";
import { createEntityId, isEntityId } from "@/lib/identity";
export type { HabitFreq } from "./frequency";

export class HabitDefinitionError extends Error {}
export class HabitDefinitionConflictError extends Error {}
export interface HabitSaveOptions { create?: boolean; mustExist?: boolean; operationId?: string; expected?: Record<string, unknown> }
export interface HabitSaveResult { id: string; name: string; created: boolean }

/**
 * 习惯频次定义：
 * - "daily"：每天一次；
 * - number N：每周 N 次；
 * - { type, count }：每周/每月 count 次。
 * Strict input and tolerant index parsing share habits/frequency.ts.
 */

/** 习惯定义，存于 vault 的 Personal/habits.json（与 rebuildIndex 读取路径一致）。 */
export interface HabitDefinition {
  id: string;
  name: string;
  icon?: string;
  iconTint?: string;
  freq?: HabitFreq;
  /** 首页打卡后提示填写记录;缺省为 true。 */
  promptForNote?: boolean;
  /** 归档=停止追踪：从打卡列表消失，历史统计仍可查看 */
  archived?: boolean;
  deleted?: boolean;
  /** Fixed due weekdays (0=Monday..6=Sunday), exclusive with freq/monthdays. */
  weekdays?: number[];
  /** Fixed due monthdays (1..31); missing dates use the last day of the month. */
  monthdays?: number[];
  /** 关联的数量型记录名:当天该 quantity>0 时此习惯自动打卡(如「背单词」关联「雅思单词」) */
  quantity?: string;
}

const DEFS_REL = "Personal/habits.json";

/**
 * 严格校验 API 输入的 freq:"daily" / 正整数(每周N次)/
 * { type: "daily"|"weekly"|"monthly", count?: 正整数 }。非法返回 null。
 */
export function parseHabitFreqInput(freq: unknown): HabitFreq | null {
  return parseHabitFrequency(freq, "strict");
}


/**
 * 新建或更新习惯定义(按 name 匹配,同名更新;未提供的字段保持原值;
 * archived 传 false 表示取消归档——不持久化空值,保持 habits.json 干净)。
 * name 一经创建不可变更——历史打卡记录以 name 落在各日笔记 frontmatter,
 * 改名会孤立历史。损坏文件拒绝写入。
 * 目标关联已收敛到目标侧(metric.source/sources,spec §9),此层不再读写
 * goal 字段;文件里残留的 goal 键解析时容忍,由迁移脚本清除。
 */
export async function upsertHabitDef(
  store: VaultStore,
  def: Omit<HabitDefinition, "id"> & { id?: string },
  options: HabitSaveOptions = {},
): Promise<HabitSaveResult> {
  return withMilestones(store, () => saveHabitDefinition(store, def, options), undefined, true, undefined, async () => {
    if (!def.id) return false;
    const current = (await readHabitDefs(store)).find(habit => habit.id === def.id);
    if (!current) return false;
    return def.freq !== undefined && (JSON.stringify(def.freq) !== JSON.stringify(current.freq) || !!current.weekdays?.length || !!current.monthdays?.length) ||
      def.weekdays !== undefined && JSON.stringify(def.weekdays) !== JSON.stringify(current.weekdays ?? []) ||
      def.monthdays !== undefined && JSON.stringify(def.monthdays) !== JSON.stringify(current.monthdays ?? []) ||
      def.archived !== undefined && def.archived !== !!current.archived ||
      def.quantity !== undefined && def.quantity !== (current.quantity ?? "");
  });
}

async function saveHabitDefinition(store: VaultStore, def: Omit<HabitDefinition, "id"> & { id?: string }, options: HabitSaveOptions): Promise<HabitSaveResult> {
  validateDefinition(def);
  def = { ...def, name: def.name.trim() };
  if (options.operationId !== undefined && !options.operationId.trim()) throw new HabitDefinitionError("Invalid operationId");
  const payloadHash = createHash("sha256").update(JSON.stringify(options.expected === undefined ? def : { def, expected: options.expected }, (_key, value) => isRecord(value)
    ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]])) : value)).digest("hex");
  let created = false;
  let id = def.id ?? "";
  await store.updateText(DEFS_REL, (current, exists) => {
    const { document, list } = parseHabitsJson(exists ? current : null);
    if (options.operationId) {
      const receipt = list.find(item => isRecord(item.workasis_create_operation) && item.workasis_create_operation.id === options.operationId);
      if (receipt) {
        if ((receipt.workasis_create_operation as Record<string, unknown>).payloadHash !== payloadHash) throw new HabitDefinitionConflictError("Operation payload conflict");
        created = true;
        id = receipt.id as string;
        return current;
      }
    }
    const entry: Record<string, unknown> = {
      ...(def.icon !== undefined ? { icon: def.icon } : {}),
      ...(def.iconTint !== undefined ? { iconTint: def.iconTint } : {}),
      ...(def.freq !== undefined ? { freq: def.freq } : {}),
      ...(def.promptForNote !== undefined ? { promptForNote: def.promptForNote } : {}),
      ...(def.archived === true ? { archived: true } : {}),
      ...(def.weekdays !== undefined ? { weekdays: [...new Set(def.weekdays)].sort((a, b) => a - b) } : {}),
      ...(def.monthdays !== undefined ? { monthdays: [...new Set(def.monthdays)].sort((a, b) => a - b) } : {}),
      ...(def.quantity !== undefined && def.quantity !== "" ? { quantity: def.quantity } : {}),
    };
    const idx = list.findIndex((item) => item.id === def.id);
    if (def.id && idx < 0) throw new HabitDefinitionConflictError("Habit does not exist");
    if (idx >= 0 && options.create) throw new HabitDefinitionConflictError("习惯已存在(编辑请用 PUT)");
    if (idx < 0 && options.mustExist) throw new HabitDefinitionConflictError("习惯不存在");
    if (idx >= 0) {
      const receipts = list[idx].workasis_edit_operations ?? {};
      if (!isRecord(receipts)) throw new HabitDefinitionError("Invalid edit receipts");
      if (options.operationId && Object.hasOwn(receipts, options.operationId)) {
        if (receipts[options.operationId] !== payloadHash) throw new HabitDefinitionConflictError("Operation payload conflict");
        return current;
      }
      if (list[idx].deleted === true) throw new HabitDefinitionConflictError("Habit is deleted");
      const defaults: Record<string, unknown> = { icon: "circle-check", freq: "daily", promptForNote: true };
      if (options.expected && Object.entries(options.expected).some(([key, value]) => {
        const current = list[idx][key] ?? (value === null ? null : defaults[key] ?? null);
        return JSON.stringify(current) !== JSON.stringify(value);
      })) throw new HabitDefinitionConflictError("Habit definition changed; reload before editing");
      const merged: Record<string, unknown> = { ...list[idx], ...entry, name: def.name };
      if (options.operationId) merged.workasis_edit_operations = { ...receipts, [options.operationId]: payloadHash };
      if (def.quantity === "") delete merged.quantity;
      if (def.archived === false) delete merged.archived;
      if (def.freq !== undefined || def.monthdays?.length) delete merged.weekdays;
      if (def.freq !== undefined || def.weekdays?.length) delete merged.monthdays;
      if (def.weekdays?.length || def.monthdays?.length) delete merged.freq;
      if (def.weekdays?.length === 0) delete merged.weekdays;
      if (def.monthdays?.length === 0) delete merged.monthdays;
      list[idx] = merged;
    } else {
      created = true;
      id = createEntityId("h", new Set(list.map(item => item.id as string)));
      if (def.weekdays?.length === 0) delete entry.weekdays;
      if (def.monthdays?.length === 0) delete entry.monthdays;
      list.push({ id, name: def.name, promptForNote: false, ...entry,
        ...(options.operationId ? { workasis_create_operation: { id: options.operationId, payloadHash } } : {}),
      });
    }
    if (list.some((item, index) => item.deleted !== true && item.name === def.name && item.id !== id && index !== idx)) throw new HabitDefinitionConflictError("Duplicate habit name");
    return `${JSON.stringify(document, null, 2)}\n`;
  }, { checked: true });
  return { id, name: def.name, created };
}

/**
 * Retain identity, metadata and receipts; deletion only changes availability.
 */
export async function deleteHabitDef(
  store: VaultStore,
  name: string
): Promise<void> {
  await withMilestones(store, () => store.updateText(DEFS_REL, (current, exists) => {
    const { document, list } = parseHabitsJson(exists ? current : null);
    const index = list.findIndex(item => item.id === name);
    if (index < 0 || list[index].deleted === true) return current;
    list[index].deleted = true;
    return `${JSON.stringify(document, null, 2)}\n`;
  }, { checked: true }), undefined, "delete");
}

/** Preserve the original container and all fields not owned by this editor. */
function parseHabitsJson(raw: string | null): { document: unknown; list: Array<Record<string, unknown>> } {
  try {
    const parsed: unknown = raw === null ? { habits: [] } : JSON.parse(raw);
    const list =
      isRecord(parsed) && Array.isArray(parsed.habits)
        ? (parsed.habits as unknown[])
        : Array.isArray(parsed)
          ? (parsed as unknown[])
           : null;
    if (!list) throw new HabitDefinitionError("Invalid habit definitions container");
    const names = new Set<string>();
    const ids = new Set<string>();
    for (const item of list) {
      validateDefinition(item);
      if (!isEntityId(item.id, "h") || ids.has(item.id)) throw new HabitDefinitionError("Invalid or duplicate habit id");
      ids.add(item.id);
      if (item.deleted !== true) {
        if (names.has(item.name)) throw new HabitDefinitionError("Duplicate habit name");
        names.add(item.name);
      }
    }
    return { document: parsed, list: list as Array<Record<string, unknown>> };
  } catch (error) {
    throw new HabitDefinitionError(`Invalid habit definitions: ${(error as Error).message}`);
  }
}

function validateDefinition(value: unknown): asserts value is Omit<HabitDefinition, "id"> & { id?: string } {
  if (!isRecord(value) || typeof value.name !== "string" || !value.name.trim()) throw new HabitDefinitionError("Invalid habit name");
  if (value.iconTint !== undefined && !isIconTint(value.iconTint)) throw new HabitDefinitionError("Invalid iconTint");
  if (value.id !== undefined && !isEntityId(value.id, "h")) throw new HabitDefinitionError("Invalid habit id");
  for (const key of ["icon", "goal", "quantity"]) if (value[key] !== undefined && typeof value[key] !== "string") throw new HabitDefinitionError(`Invalid ${key}`);
  for (const key of ["archived", "deleted", "promptForNote"]) if (value[key] !== undefined && typeof value[key] !== "boolean") throw new HabitDefinitionError(`Invalid ${key}`);
  if (value.freq !== undefined && parseHabitFreqInput(value.freq) === null) throw new HabitDefinitionError("Invalid frequency");
  const scheduleError = validateHabitSchedule(value);
  if (scheduleError) throw new HabitDefinitionError(scheduleError);
}


function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/**
 * 缺失文件返回空数组；损坏文件抛错，禁止覆盖为可编辑的空列表。
 */
export async function readHabitDefs(
  store: VaultStore
): Promise<HabitDefinition[]> {
  const raw = await store.readTextIfExists(DEFS_REL);
  return parseHabitsJson(raw).list
    .filter(
      (item): item is Record<string, unknown> & { name: string } =>
        typeof item.name === "string" && item.name !== ""
    )
    .map((item) => ({
      id: item.id as string,
      name: item.name,
      ...(typeof item.icon === "string" ? { icon: item.icon } : {}),
      ...(isIconTint(item.iconTint) ? { iconTint: item.iconTint } : {}),
      ...(item.freq !== undefined ? { freq: item.freq as HabitFreq } : {}),
      ...(typeof item.promptForNote === "boolean" ? { promptForNote: item.promptForNote } : {}),
      ...(typeof item.quantity === "string" ? { quantity: item.quantity } : {}),
      ...(item.archived === true ? { archived: true } : {}),
      ...(item.deleted === true ? { deleted: true } : {}),
      ...(Array.isArray(item.monthdays) ? { monthdays: item.monthdays as number[] } : {}),
      ...(Array.isArray(item.weekdays)
        ? {
            weekdays: (item.weekdays as unknown[]).filter(
              (d): d is number =>
                typeof d === "number" && Number.isInteger(d) && d >= 0 && d <= 6
            ),
          }
        : {}),
    }));
}
