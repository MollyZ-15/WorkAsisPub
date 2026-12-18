import dayjs from "dayjs";
import { VaultStore } from "@/lib/vault/store";
import { applyFact, type ApplyFactInput } from "@/lib/vault/intake";
import { factErrorResponse } from "@/lib/vault/records";
import { habitsView, isValidDate } from "@/lib/habits/view";

import { dbPath, vaultPath } from "@/lib/env";

function badRequest(message: string): Response {
  return Response.json({ error: message }, { status: 400 });
}

/** 解析并校验 ?date=；缺省为今天；非法返回 null。 */
function resolveDate(request: Request): string | null {
  const d = new URL(request.url).searchParams.get("date");
  if (d === null) return dayjs().format("YYYY-MM-DD");
  return isValidDate(d) ? d : null;
}

/** GET /api/habits?date=YYYY-MM-DD — 当日习惯列表（含完成状态与统计）。 */
export async function GET(request: Request) {
  const date = resolveDate(request);
  if (date === null) return badRequest("date 格式须为 YYYY-MM-DD");
  try {
    const habits = await habitsView(new VaultStore(vaultPath()), dbPath(), date);
    return Response.json({ habits });
  } catch (error) { return factErrorResponse(error); }
}

/** POST /api/habits — 打卡。body: { name, date, note? }；date 支持过去日期（补记）。 */
export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return badRequest("请求体须为 JSON");
  }
  if (typeof body !== "object" || body === null) {
    return badRequest("请求体须为 JSON 对象");
  }
  const { name, date, note, operationId, expectedValue, done = true, noteOnly } = body as Record<string, unknown>;
  if (typeof name !== "string" || name.trim() === "") {
    return badRequest("name 不能为空");
  }
  if (typeof date !== "string" || !isValidDate(date)) {
    return badRequest("date 格式须为 YYYY-MM-DD");
  }
  if (note !== undefined && typeof note !== "string") {
    return badRequest("note 须为字符串");
  }

  try {
    const store = new VaultStore(vaultPath());
    const result = await applyFact(store, dbPath(), { date, operationId, expected: expectedValue, kind: "habit", id: name, done: noteOnly === true ? undefined : done, note, noteOnly } as ApplyFactInput);
    return Response.json({ ...result, habits: await habitsView(store, dbPath(), date) });
  } catch (error) { return factErrorResponse(error); }
}
