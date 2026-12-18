import dayjs from "dayjs";
import { indexHabitDefinition } from "@/lib/stats/habits";
import { isIconTint } from "@/components/ui/tints";
import { VaultStore } from "@/lib/vault/store";
import { dbPath, vaultPath } from "@/lib/env";
import { factErrorResponse } from "@/lib/vault/records";
import { habitsView } from "@/lib/habits/view";
import { validateHabitSchedule } from "@/lib/habits/frequency";
import {
  parseHabitFreqInput,
  upsertHabitDef,
  type HabitDefinition,
  type HabitSaveOptions,
} from "@/lib/habits/definitions";

export function openStore(): VaultStore {
  return new VaultStore(vaultPath());
}

export function badRequest(message: string): Response {
  return Response.json({ error: message }, { status: 400 });
}

/** 解析并校验 definitions 请求体;name 仅在出现时不允许为空串(POST 再自行要求必填)。 */
export async function parseDefBody(
  request: Request
): Promise<(Partial<HabitDefinition> & { operationId?: string; expected?: Record<string, unknown> }) | Response> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return badRequest("请求体须为 JSON");
  }
  if (typeof body !== "object" || body === null) {
    return badRequest("请求体须为 JSON 对象");
  }
  const { name, icon, iconTint, freq, archived, weekdays, monthdays, quantity, promptForNote, operationId, expected } = body as Record<
    string,
    unknown
  >;
  if (operationId !== undefined && (typeof operationId !== "string" || !operationId.trim() || operationId.length > 200)) return badRequest("Invalid operationId");
    if (expected !== undefined && (!expected || typeof expected !== "object" || Array.isArray(expected) || Object.keys(expected).some(key => !["name", "icon", "iconTint", "freq", "archived", "weekdays", "monthdays", "quantity", "promptForNote"].includes(key)))) return badRequest("Invalid expected definition fields");
  if (iconTint !== undefined && !isIconTint(iconTint)) return badRequest("Invalid iconTint");
  const scheduleError = validateHabitSchedule({ freq, weekdays, monthdays });
  if (scheduleError) return badRequest(scheduleError);
  if (quantity !== undefined && typeof quantity !== "string") return badRequest("quantity 须为字符串");
  if (name !== undefined && (typeof name !== "string" || name.trim() === "")) {
    return badRequest("name 不能为空");
  }
  if (icon !== undefined && typeof icon !== "string") {
    return badRequest("icon 须为字符串");
  }
  if (archived !== undefined && typeof archived !== "boolean") {
    return badRequest("archived 须为布尔值");
  }
  if (promptForNote !== undefined && typeof promptForNote !== "boolean") {
    return badRequest("promptForNote 须为布尔值");
  }
  let parsedFreq;
  if (freq !== undefined) {
    parsedFreq = parseHabitFreqInput(freq);
    if (parsedFreq === null) {
      return badRequest("freq 须为 daily / 正整数 / { type, count }");
    }
  }
  let parsedWeekdays: number[] | undefined;
  if (weekdays !== undefined) {
    if (
      !Array.isArray(weekdays) ||
      weekdays.some(
        (d) => typeof d !== "number" || !Number.isInteger(d) || d < 0 || d > 6
      )
    ) {
      return badRequest("weekdays 须为 0(周一)到 6(周日)的整数数组");
    }
    parsedWeekdays = [...new Set(weekdays as number[])].sort();
  }
  return {
    ...(expected !== undefined ? { expected: expected as Record<string, unknown> } : {}),
    ...(typeof operationId === "string" ? { operationId } : {}),
    ...(typeof name === "string" ? { name: name.trim() } : {}),
    ...(typeof icon === "string" ? { icon } : {}),
    ...(isIconTint(iconTint) ? { iconTint } : {}),
    ...(parsedFreq !== undefined ? { freq: parsedFreq } : {}),
    ...(typeof quantity === "string" ? { quantity } : {}),
    ...(typeof archived === "boolean" ? { archived } : {}),
    ...(typeof promptForNote === "boolean" ? { promptForNote } : {}),
    ...(parsedWeekdays !== undefined ? { weekdays: parsedWeekdays } : {}),
    ...(Array.isArray(monthdays) ? { monthdays: [...new Set(monthdays as number[])].sort((a, b) => a - b) } : {}),
  };
}

/** 写入定义、更新索引并返回最新视图(与打卡读写接口同一响应形状)。 */
export async function saveAndRespond(
  store: VaultStore,
  def: Omit<HabitDefinition, "id"> & { id?: string },
  options: HabitSaveOptions = {},
): Promise<Response> {
  try {
  const result = await upsertHabitDef(store, def, options);
  try { await indexHabitDefinition(store, dbPath(), result.id); }
  catch { return Response.json({ result, saved: true, refreshFailed: true, error: "Saved, but index refresh failed. Retry the same operation." }, { status: 503 }); }
  const today = dayjs().format("YYYY-MM-DD");
  return Response.json({ result, habits: await habitsView(store, dbPath(), today) });
  } catch (error) { return factErrorResponse(error); }
}
