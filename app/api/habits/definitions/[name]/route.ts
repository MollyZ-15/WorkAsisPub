import { deleteHabitDef, readHabitDefs } from "@/lib/habits/definitions";
import { factErrorResponse } from "@/lib/vault/records";
import { habitsView } from "@/lib/habits/view";
import { dbPath } from "@/lib/env";
import dayjs from "dayjs";
import { openStore, parseDefBody, saveAndRespond } from "../shared";

/** PUT /api/habits/definitions/:name — 编辑习惯的 icon/freq(name 不可变)。 */
export async function PUT(
  request: Request,
  { params }: { params: Promise<{ name: string }> }
) {
  const { name } = await params;
  if (name.trim() === "") {
    return Response.json({ error: "name 不能为空" }, { status: 400 });
  }
  const parsed = await parseDefBody(request);
  if (parsed instanceof Response) return parsed;

  const store = openStore();
  try {
  const existing = await readHabitDefs(store);
  const current = existing.find((d) => d.id === name);
  if (!current) {
    return Response.json({ error: "习惯不存在" }, { status: 404 });
  }

  const { operationId, expected, ...def } = parsed;
  return saveAndRespond(store, { ...def, id: name, name: def.name ?? current.name }, { mustExist: true, operationId, expected });
  } catch (error) { return factErrorResponse(error); }
}

/**
 * DELETE /api/habits/definitions/:name — 删除习惯定义。
 * Retains identity and facts; no projection rebuild is needed.
 */
export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ name: string }> }
) {
  const { name } = await params;
  if (name.trim() === "") {
    return Response.json({ error: "name 不能为空" }, { status: 400 });
  }

  const store = openStore();
  try {
  const existing = await readHabitDefs(store);
  if (!existing.some((d) => d.id === name)) {
    return Response.json({ error: "习惯不存在" }, { status: 404 });
  }

  await deleteHabitDef(store, name);
  const today = dayjs().format("YYYY-MM-DD");
  return Response.json({ habits: await habitsView(store, dbPath(), today) });
  } catch (error) { return factErrorResponse(error); }
}
