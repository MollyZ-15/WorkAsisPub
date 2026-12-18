import { appDbPath } from "@/lib/env";
import { dismissCandidate } from "@/lib/achievements/extract";
import { listPending } from "@/lib/achievements/pending";
import { parseDomainFilter } from "@/lib/mode";

/**
 * POST /api/achievements/pending/dismiss — 「忽略」:丢弃候选并记录
 * fingerprint,同类成就不再提议。body: { id, domain? }。
 * 返回最新待确认列表(与 GET 同一套归属筛选)。
 */
export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "请求体须为 JSON" }, { status: 400 });
  }
  const { id, domain: rawDomain } = (body ?? {}) as Record<string, unknown>;
  if (typeof id !== "string" || id === "") {
    return Response.json({ error: "id 不能为空" }, { status: 400 });
  }
  const domain = parseDomainFilter(rawDomain);
  if (domain === null) {
    return Response.json({ error: "domain 须为 life/work/all" }, { status: 400 });
  }

  const appDb = appDbPath();
  try {
    dismissCandidate(appDb, id);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const status = message.startsWith("候选不存在") ? 404 : 409;
    return Response.json({ error: message }, { status });
  }
  return Response.json({ items: listPending(appDb, domain) });
}
