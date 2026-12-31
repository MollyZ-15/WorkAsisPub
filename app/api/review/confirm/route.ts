import { VaultStore } from "@/lib/vault/store";
import { appDbPath, vaultPath } from "@/lib/env";
import { reviewKindOf } from "@/lib/review/data";
import { persistConfirmedReview, streamReviewSuggestion } from "@/lib/review/generate";
import { parseDomainFilter } from "@/lib/mode";
import { enqueueVaultJob, vaultJobStatus } from "@/lib/vault/background-jobs";
import { reviewDraftKey, reviewSuggestionVersion } from "@/lib/review/background";
import { getDraft } from "@/lib/review/store";

/**
 * POST /api/review/confirm { id, content } — 确认保存:
 * 内容先落独立周/月/年复盘文件(Obsidian 可见,durability 不变,失败整体报错);
 * 随后 text/plain 流式返回 AI 建议(成就卡/下期计划),失败/超时 = 空流。
 */
export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "请求体须为 JSON" }, { status: 400 });
  }
  const { id, content, domain: rawDomain } = (body ?? {}) as Record<string, unknown>;
  if (typeof id !== "string" || reviewKindOf(id) === null) {
    return Response.json({ error: "非法的复盘 id" }, { status: 400 });
  }
  if (typeof content !== "string" || content.trim() === "") {
    return Response.json({ error: "复盘内容不能为空" }, { status: 400 });
  }
  const domain = parseDomainFilter(rawDomain);
  if (domain === null || domain === "all")
    return Response.json({ error: "Invalid domain" }, { status: 400 });
  const store = new VaultStore(vaultPath());
  const appDb = appDbPath();
  let revision: number;
  try {
    revision = await persistConfirmedReview(store, appDb, id, content.trim(), domain);
  } catch (err) {
    return Response.json(
      { error: `确认失败:${err instanceof Error ? err.message : String(err)}` },
      { status: 503 }
    );
  }
  if (request.headers.get("accept") === "application/json") {
    let suggestionPending = false;
    try {
      const updated = getDraft(appDb, reviewDraftKey(id, domain));
      if (updated?.content === content.trim()) {
        const job = enqueueVaultJob(appDb, store, {
          kind: "review-suggestion", target: id, domain, version: reviewSuggestionVersion(revision, content, updated.updatedAt),
        }, true);
        const status = vaultJobStatus(appDb, store, job);
        suggestionPending = status === "queued" || status === "running";
      }
    } catch { /* The confirmed review is already durable. */ }
    return Response.json({ saved: true, suggestionPending });
  }
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      try {
        for await (const chunk of streamReviewSuggestion(store, appDb, id, content.trim(), revision, domain, undefined, { budgetMs: 5_000, signal: request.signal })) {
          controller.enqueue(encoder.encode(chunk));
        }
      } catch {
        // 建议可选:确认已落盘,失败直接关流
      } finally {
        controller.close();
      }
    },
  });
  return new Response(stream, {
    headers: {
      "content-type": "text/plain; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}
