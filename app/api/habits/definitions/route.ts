import { readHabitDefs } from "@/lib/habits/definitions";
import { openStore, parseDefBody, saveAndRespond, badRequest } from "./shared";
import { factErrorResponse } from "@/lib/vault/records";

export async function GET() {
  try { return Response.json({ habits: await readHabitDefs(openStore()) }); }
  catch (error) { return factErrorResponse(error); }
}

/** POST /api/habits/definitions — 新建习惯。body: { name, icon?, freq? }。 */
export async function POST(request: Request) {
  const parsed = await parseDefBody(request);
  if (parsed instanceof Response) return parsed;
  if (parsed.name === undefined) {
    return badRequest("name 不能为空");
  }

  const store = openStore();
  const { operationId, ...def } = parsed;
  return saveAndRespond(store, { ...def, name: parsed.name }, { create: true, operationId });
}
