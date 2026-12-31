import { randomUUID } from "node:crypto";
import path from "node:path";
import { peekVaultGeneration } from "@/lib/agent/vault-context";
import { encodeStreamEvent, type StreamActivity, type StreamEvent, type StreamTerminal } from "@/lib/agent/stream-events";
import { vaultPath } from "@/lib/env";
import type { Domain } from "@/lib/mode";
import type { VaultStore } from "@/lib/vault/store";
import { streamReview } from "./generate";
import { discardRevision, getDraft } from "./store";

type Result = { content: string; updatedAt?: string };
type Owner = "manual" | "background";
type Event = StreamEvent<Result>;
type Run = {
  id: string;
  owner: Owner;
  controller: AbortController;
  accepted: string;
  provisional: string;
  activity?: StreamActivity;
  terminal?: StreamTerminal<Result>;
  subscribers: Set<(event: Event) => void>;
  done: PromiseWithResolvers<StreamTerminal<Result>>;
};
const state = globalThis as typeof globalThis & { workasisReviewLiveRuns?: Map<string, Run> };
const runs = state.workasisReviewLiveRuns ??= new Map();
const keyId = (id: string, domain: Domain) => domain === "work" ? `work:${id}` : id;
const scope = (store: VaultStore, appDb: string, id: string, domain: Domain) =>
  JSON.stringify([path.resolve(appDb), store.rootPath, peekVaultGeneration(appDb), domain, id, discardRevision(appDb, keyId(id, domain))]);

export function activeReviewRun(store: VaultStore, appDb: string, id: string, domain: Domain) {
  const run = runs.get(scope(store, appDb, id, domain));
  return run && !run.terminal ? { id: run.id, owner: run.owner } : undefined;
}
export function findReviewRun(store: VaultStore, appDb: string, id: string, domain: Domain, runId: string) {
  const run = runs.get(scope(store, appDb, id, domain));
  return run?.id === runId ? run : undefined;
}
export function cancelReviewRun(run: Run) {
  if (run.owner !== "manual" || run.terminal) return false;
  run.controller.abort(new Error("已停止生成，原有草稿保留"));
  return true;
}

export function startReviewRun(store: VaultStore, indexDb: string, appDb: string, id: string, today: string, domain: Domain, owner: Owner,
  guard?: () => boolean | Promise<boolean>) {
  const key = scope(store, appDb, id, domain);
  const existing = runs.get(key);
  if (existing && !existing.terminal) return existing;
  const run: Run = { id: randomUUID(), owner, controller: new AbortController(), accepted: "", provisional: "", subscribers: new Set(), done: Promise.withResolvers() };
  runs.set(key, run);
  const send = (event: Event) => { for (const subscriber of run.subscribers) subscriber(event); };
  const finish = (terminal: StreamTerminal<Result>) => {
    run.terminal = terminal;
    send(terminal);
    run.subscribers.clear();
    run.done.resolve(terminal);
    // Short-lived terminal snapshot permits replay of a just-completed response.
    const timer = setTimeout(() => { if (runs.get(key) === run) runs.delete(key); }, 60_000);
    timer.unref();
  };
  const current = () => {
    if (run.controller.signal.aborted || path.resolve(vaultPath()) !== store.rootPath) return false;
    return scope(store, appDb, id, domain) === key;
  };
  const permitted = async () => current() && (!guard || await guard());
  // Only the owner can stop the model. A vanished reader never aborts this run.
  // A stale data location/discard/worker lease is not allowed to keep using AI.
  const watcher = setInterval(() => {
    void permitted().then(ok => { if (!ok) run.controller.abort(new Error("任务已失效，原有草稿保留")); }).catch(() => run.controller.abort());
  }, 1000);
  watcher.unref();
  const deadline = setTimeout(() => run.controller.abort(new Error("生成超过本次任务时间预算")), 30 * 60_000);
  deadline.unref();
  void (async () => {
    const gen = streamReview(store, indexDb, appDb, id, today, domain, {
      signal: run.controller.signal,
      canCommit: permitted,
      onlyIfMissing: owner === "background",
      onProgress(activity) { run.activity = activity; send({ type: "activity", activity }); },
      preview(delta) {
        if (delta === null) {
          run.provisional = "";
          send({ type: "text_replace", text: run.accepted, stage: "repair", verified: false });
        } else {
          // Same separator as the old preview renderer, inserted once per attempt.
          const visible = !run.provisional && run.accepted ? "\n" + delta : delta;
          run.provisional += visible;
          send({ type: "text_delta", text: visible });
        }
      },
    });
    try {
      for (;;) {
        const step = await gen.next();
        if (step.done) {
          const saved = getDraft(appDb, keyId(id, domain));
          if (!current() || saved?.status !== "draft" || saved.content !== step.value) throw new Error("任务已失效，原有草稿保留");
          finish({ type: "terminal", status: "success", result: { content: saved.content, updatedAt: saved.updatedAt } });
          break;
        }
        run.accepted += step.value;
        run.provisional = "";
        send({ type: "text_replace", text: run.accepted, stage: "validated", verified: false });
      }
    } catch (error) {
      finish({ type: "terminal", status: run.controller.signal.aborted ? "cancelled" : "error",
        error: run.controller.signal.aborted ? "已停止生成，原有草稿保留" : error instanceof Error ? error.message : "生成失败" });
    } finally {
      clearInterval(watcher);
      clearTimeout(deadline);
      await gen.return("");
    }
  })();
  return run;
}

export function reviewRunResponse(run: Run, signal?: AbortSignal) {
  const encoder = new TextEncoder();
  let detach: (() => void) | undefined;
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;
      let heartbeat: ReturnType<typeof setInterval> | undefined;
      const cleanup = () => {
        if (closed) return;
        closed = true;
        clearInterval(heartbeat);
        run.subscribers.delete(receive);
        signal?.removeEventListener("abort", cleanup);
        try { controller.close(); } catch { /* Reader already left. */ }
      };
      const enqueue = (text: string) => {
        if (closed) return;
        try { controller.enqueue(encoder.encode(text)); } catch { cleanup(); }
      };
      const receive = (event: Event) => {
        enqueue(encodeStreamEvent(event));
        if (event.type === "terminal") cleanup();
      };
      detach = cleanup;
      signal?.addEventListener("abort", cleanup, { once: true });
      if (signal?.aborted) { cleanup(); return; }
      receive({ type: "text_replace", text: run.accepted, verified: false, stage: "validated" });
      if (run.provisional) receive({ type: "text_delta", text: run.provisional });
      if (run.activity) receive({ type: "activity", activity: run.activity });
      if (run.terminal) { receive(run.terminal); return; }
      run.subscribers.add(receive);
      heartbeat = setInterval(() => enqueue(": keep-alive\n\n"), 15_000);
    },
    cancel() { detach?.(); },
  });
  return new Response(body, { headers: {
    "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-store, no-transform",
    "x-accel-buffering": "no", "x-workasis-review-run": run.id, "x-workasis-review-owner": run.owner,
    "x-workasis-stream": "1",
  } });
}
