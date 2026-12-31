import { VaultStore } from "@/lib/vault/store";
import { appDbPath, vaultPath } from "@/lib/env";
import { confirmCandidate } from "@/lib/achievements/extract";
import { listPending } from "@/lib/achievements/pending";
import type { ImageInput } from "@/lib/achievements/image";
import { isDomain, parseDomainFilter, type Domain } from "@/lib/mode";

/**
 * POST /api/achievements/pending/confirm — 「上墙」:候选落 vault
 * Achievements/(仅此路径写 vault 文件),队列标记 confirmed。
 * body: { id, image?, domain?, targetDomain?, title?, note? }。domain 是队列筛选，
 * targetDomain 是用户选择的最终归属（缺省沿用候选）。返回确认归属及原筛选的待确认列表。
 */
export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "请求体须为 JSON" }, { status: 400 });
  }
  const { id, image, domain: rawDomain, targetDomain, title, note } = (body ?? {}) as Record<string, unknown>;
  if (typeof id !== "string" || id === "") {
    return Response.json({ error: "id 不能为空" }, { status: 400 });
  }
  const domain = parseDomainFilter(rawDomain);
  if (domain === null) {
    return Response.json({ error: "domain 须为 life/work/all" }, { status: 400 });
  }
  if (targetDomain !== undefined && !isDomain(targetDomain)) {
    return Response.json({ error: "成就归属须为 life/work" }, { status: 400 });
  }
  const edits: { title?: string; note?: string; targetDomain?: Domain } = {};
  if (isDomain(targetDomain)) edits.targetDomain = targetDomain;
  if (title !== undefined) {
    if (typeof title !== "string" || title.trim() === "") {
      return Response.json({ error: "标题不能为空" }, { status: 400 });
    }
    edits.title = title.trim();
  }
  if (note !== undefined) {
    if (typeof note !== "string") {
      return Response.json({ error: "小记须为字符串" }, { status: 400 });
    }
    edits.note = note.trim();
  }

  const appDb = appDbPath();
  let confirmedDomain: Domain;
  try {
    const confirmed = await confirmCandidate(
      new VaultStore(vaultPath()),
      appDb,
      id,
      image as ImageInput | undefined,
      edits,
    );
    confirmedDomain = confirmed.domain;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const status = message.startsWith("候选不存在") ? 404 : 409;
    return Response.json({ error: message }, { status });
  }
  return Response.json({ items: listPending(appDb, domain), confirmedDomain });
}
