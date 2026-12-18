import { VaultStore } from "@/lib/vault/store";
import { dbPath, vaultPath } from "@/lib/env";
import { applyFact, retractFact, type ApplyFactInput, type RetractFactInput } from "@/lib/vault/intake";
import { factErrorResponse, FactInputError } from "@/lib/vault/records";
import { listEvents } from "@/lib/stats/events";
import { isValidDate } from "@/lib/date";
import { after } from "next/server";
import { extractTravel } from "@/lib/travel/extract";
import { isSameOrigin } from "@/lib/same-origin";

export const runtime = "nodejs";

/** GET /api/events?from=YYYY-MM-DD&to=YYYY-MM-DD — 与区间有交集的事件（只读索引，无副作用）。 */
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const from = params.get("from");
  const to = params.get("to");
  if (from === null || to === null || !isValidDate(from) || !isValidDate(to)) {
    return Response.json({ error: "from/to 格式须为 YYYY-MM-DD" }, { status: 400 });
  }
  if (from > to) return Response.json({ error: "from 不能晚于 to" }, { status: 400 });
  try {
    return Response.json({ events: listEvents(dbPath(), from, to) });
  } catch (error) { return factErrorResponse(error); }
}

/**
 * POST /api/events — 事件事实写入（add/update/delete）。
 * body: {date, operationId, action, id?, type?, title?, start?, end?, people?, note?, fromDate?}
 * update 为全量替换：调用方提交完整表单状态（end/people/note 省略即删除）。
 */
export async function POST(request: Request) {
  if (!isSameOrigin(request)) {
    return Response.json({ error: "不允许跨站请求。" }, { status: 403 });
  }
  try {
    const body = await request.json().catch(() => { throw new FactInputError("Expected JSON"); });
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new FactInputError("Expected object");
    const { date, operationId, action, id, type, title, start, end, people, note, fromDate, goalId, goalRel } = body;
    const store = new VaultStore(vaultPath());
    const result = action === "delete"
      ? await retractFact(store, dbPath(), { kind: "event", id, fromDate, operationId } as RetractFactInput)
      : await applyFact(store, dbPath(), {
          date, operationId,
          kind: "event", action, id, type, title, start, end, people, note, fromDate, goalId, goalRel,
        } as ApplyFactInput);
    if (action !== "delete") {
      try { after(() => extractTravel(store, date, id)); }
      catch { /* Background scheduling is best-effort; never fail a saved event. */ }
    }
    return Response.json(result);
  } catch (error) { return factErrorResponse(error); }
}
