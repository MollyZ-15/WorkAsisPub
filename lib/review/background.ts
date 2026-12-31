import dayjs from "dayjs";
import { dbPath } from "../env";
import { jobContentVersion, type VaultJob } from "../vault/background-jobs";
import type { VaultStore } from "../vault/store";
import { readConfirmed, reviewStatus, streamReviewSuggestion } from "./generate";
import { discardRevision, getDraft } from "./store";
import { startReviewRun } from "./live-run";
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
    const run = startReviewRun(store, dbPath(), file, target, dayjs().format("YYYY-MM-DD"), domain, "background", guard);
    // If a user started the same review first, do not turn their explicit cancellation
    // into a background retry. Both readers observe the same owner.
    if (run.owner === "manual") return;
    const terminal = await run.done.promise;
    if (terminal.status === "error") throw new Error(terminal.error ?? "生成失败");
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
  const controller = new AbortController();
  const watcher = setInterval(() => {
    if (!current() || !matchesVersion()) controller.abort();
  }, 1000);
  watcher.unref();
  try {
    for await (const _chunk of streamReviewSuggestion(store, file, target, content, revision, domain, guard, {
      signal: controller.signal, throwOnError: true,
    })) { /* Structured suggestion is only displayed after validation. */ }
  } catch (error) {
    if (!controller.signal.aborted) throw error;
  } finally { clearInterval(watcher); }
}
