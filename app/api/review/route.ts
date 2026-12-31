import dayjs from "dayjs";
import { VaultStore } from "@/lib/vault/store";
import { appDbPath, vaultPath } from "@/lib/env";
import { relForReviewId, reviewKindOf } from "@/lib/review/data";
import { reviewWeekId } from "@/lib/review/period";
import { formatReviewSuggestion } from "@/lib/review/suggestion";
import { readTemplate } from "@/lib/review/template";
import {
  readConfirmed,
  reviewDue,
  reviewStatus,
} from "@/lib/review/generate";
import { discardDraft, discardRevision, getDraft } from "@/lib/review/store";
import { parseDomainFilter, type Domain } from "@/lib/mode";
import { enqueueVaultJob, reviewJobPending, reviewJobStatus } from "@/lib/vault/background-jobs";
import { activeReviewRun } from "@/lib/review/live-run";
import { reviewSuggestionVersion } from "@/lib/review/background";

/** 复盘不支持「跨域全貌」:缺省 life,all/非法值 400。 */
function requestDomain(url: string): Domain | Response {
  const domain = parseDomainFilter(new URL(url).searchParams.get("domain"));
  if (domain === null || domain === "all")
    return Response.json({ error: "Invalid domain" }, { status: 400 });
  return domain;
}

/** 草稿键按域隔离(与 lib/review/generate.ts 同一约定)。 */
function draftId(domain: Domain, id: string): string {
  return domain === "work" ? `work:${id}` : id;
}

/**
 * GET /api/review?id=YYYY-Www | YYYY-MM-Wn | YYYY-MM | YYYY — 复盘页数据:
 * 三态 + 初稿 + 已确认文本 + 当前模板。到点(周日 21:30/每月 1 号,可配)
 * 且无初稿时安排后台生成。
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const domain = requestDomain(request.url);
  if (domain instanceof Response) return domain;
  const did = (id: string) => draftId(domain, id);
  const today = dayjs().format("YYYY-MM-DD");
  const id = url.searchParams.get("id") ?? reviewWeekId(today);
  const kind = reviewKindOf(id);
  if (kind === null) {
    return Response.json({ error: "非法的复盘 id" }, { status: 400 });
  }

  const store = new VaultStore(vaultPath());
  const appDb = appDbPath();
  const status = await reviewStatus(store, appDb, id, domain);
  const revision = discardRevision(appDb, did(id));
  let generationPending = false;
  if (status === "none" && revision === 0 && reviewDue(id) && process.env.REVIEW_AUTO !== "off" && process.env.VAULT_MIRROR_MODE !== "1") {
    const job = { kind: "review-draft" as const, target: id, domain, version: String(revision) };
    try {
      enqueueVaultJob(appDb, store, job);
      generationPending = reviewJobPending(appDb, store, job);
    } catch { /* The review remains available if automatic generation cannot queue. */ }
  }

  const draft = getDraft(appDb, did(id));
  const confirmed = status === "confirmed" ? await readConfirmed(store, id, domain) : null;
  const suggestionStatus = confirmed !== null && draft?.content === confirmed ? reviewJobStatus(appDb, store, {
    kind: "review-suggestion", target: id, domain, version: reviewSuggestionVersion(revision, confirmed, draft.updatedAt),
  }) : undefined;
  const suggestionPending = suggestionStatus === "queued" || suggestionStatus === "running";
  const live = activeReviewRun(store, appDb, id, domain);
  return Response.json({
    id,
    kind,
    status,
    generationPending: generationPending || live !== undefined,
    generationRunId: live?.id,
    generationRunOwner: live?.owner,
    suggestionPending,
    suggestionStatus,
    draft: status === "draft" ? (draft?.content ?? null) : null,
    confirmed,
    draftUpdatedAt: draft?.updatedAt ?? null,
    suggestion: confirmed && draft?.content === confirmed
      ? formatReviewSuggestion(draft.suggestion, confirmed) : null,
    template: await readTemplate(store, kind, id, domain),
  });
}

/** Deleting a saved review requires an explicit scope, unlike discarding a draft. */
export async function DELETE(request: Request) {
  const domain = requestDomain(request.url);
  if (domain instanceof Response) return domain;
  const id = new URL(request.url).searchParams.get("id");
  if (id === null || reviewKindOf(id) === null) {
    return Response.json({ error: "非法的复盘 id" }, { status: 400 });
  }
  const store = new VaultStore(vaultPath());
  const appDb = appDbPath();
  if (new URL(request.url).searchParams.get("scope") === "confirmed") {
    await store.deleteFile(relForReviewId(id, domain));
    discardDraft(appDb, draftId(domain, id), true);
    return Response.json({ ok: true, id });
  }
  if (await reviewStatus(store, appDb, id, domain) === "confirmed" || getDraft(appDb, draftId(domain, id))?.status === "confirmed") {
    return Response.json({ error: "已确认的复盘不能丢弃" }, { status: 409 });
  }
  discardDraft(appDb, draftId(domain, id));
  return Response.json({ ok: true, id });
}
