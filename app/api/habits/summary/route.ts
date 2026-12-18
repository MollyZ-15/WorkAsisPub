import { isValidDate } from "@/lib/date";
import { vaultPath, dbPath } from "@/lib/env";
import { VaultStore } from "@/lib/vault/store";
import { factErrorResponse } from "@/lib/vault/records";
import { habitPeriodSummary } from "@/lib/habits/period-summary";

export async function GET(request: Request) {
  const query = new URL(request.url).searchParams;
  const from = query.get("from");
  const to = query.get("to");
  if (!from || !to || !isValidDate(from) || !isValidDate(to) || from > to) {
    return Response.json({ error: "from/to 须为有效的 YYYY-MM-DD，且 from 不晚于 to" }, { status: 400 });
  }
  try {
    return Response.json(await habitPeriodSummary(new VaultStore(vaultPath()), dbPath(), from, to));
  } catch (error) { return factErrorResponse(error); }
}
