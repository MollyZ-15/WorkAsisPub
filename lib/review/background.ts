import dayjs from "dayjs";
import { dbPath } from "../env";
import { jobContentVersion, type VaultJob } from "../vault/background-jobs";
import type { VaultStore } from "../vault/store";
import { readConfirmed, reviewStatus, streamReview, streamReviewSuggestion } from "./generate";
import { discardRevision, getDraft } from "./store";
import { fullWeekForFragment } from "./period";

export const reviewDraftKey = (id: string, domain: VaultJob["domain"]) => domain === "work" ? `work:${id}` : id;
export const reviewSuggestionVersion = (revision: number, content: string, updatedAt: string) => `${revision}:${updatedAt}:${jobContentVersion(content.trim())}`;

export async function runReviewJob(store: VaultStore, file: string, job: VaultJob, current: () => boolean): Promise<void> {
  const { target, domain, version } = job;
  const key = reviewDraftKey(target, domain);
  if (job.kind === "review-draft") {
    if (fullWeekForFragment(target)) return;
    if (!current() || version !== String(discardRevision(file, key)) || await reviewStatus(store, file, target, domain) !== "none") return;
    const guard = async () => current() && version === String(discardRevision(file, key)) && await reviewStatus(store, file, target, domain) === "none";
    for await (const _chunk of streamReview(store, dbPath(), file, target, dayjs().format("YYYY-MM-DD"), domain, { canCommit: guard, onlyIfMissing: true })) { /* Persist the generated draft. */ }
    return;
  }
  const content = await readConfirmed(store, target, domain);
  const revision = discardRevision(file, key);
  const matchesVersion = () => {
    const latest = getDraft(file, key);
    return latest?.status === "confirmed" && latest.content === content &&
      version === reviewSuggestionVersion(discardRevision(file, key), content, latest.updatedAt);
  };
  if (!content || !current() || !matchesVersion()) return;
  const guard = async () => content === await readConfirmed(store, target, domain) && current() && matchesVersion();
  for await (const _chunk of streamReviewSuggestion(store, file, target, content, revision, domain, guard)) { /* Optional suggestion. */ }
}
