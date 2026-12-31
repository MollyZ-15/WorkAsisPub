import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { POST as generate } from "@/app/api/review/generate/route";
import { POST as confirm } from "@/app/api/review/confirm/route";
import { GET as review } from "@/app/api/review/route";
import { getGateway } from "@/lib/agent/gateway";
import { readStreamEvents, type StreamEvent } from "@/lib/agent/stream-events";
import { VaultStore } from "@/lib/vault/store";
import { writeTemplate } from "@/lib/review/template";
import { getDraft, saveDraft } from "@/lib/review/store";
import { rebuildIndex } from "@/lib/stats/habits";
import { enqueueVaultJob, processVaultJob } from "@/lib/vault/background-jobs";
import type { Domain } from "@/lib/mode";
import type { ReviewKind } from "@/lib/review/period";

let root: string, db: string, index: string, store: VaultStore;
const POST = (body: unknown) => new Request("http://test/api/review/generate", {
  method: "POST", headers: { "content-type": "application/json", accept: "text/event-stream", "x-workasis-stream": "1" },
  body: JSON.stringify(body),
});
const activity = { phase: "running" as const, event: "reasoning-delta" as const, elapsedMs: 140_000, observedTextChars: 0, observedReasoningEvents: 100, observedToolEvents: 0 };
const read = async (response: Response, events: StreamEvent[] = []) => readStreamEvents<{ content: string }>(response, e => events.push(e));
const reviewData = (id: string, domain: Domain) => review(new Request(`http://test/api/review?id=${id}&domain=${domain}`)).then(r => r.json());
const key = (id: string, domain: Domain) => domain === "work" ? `work:${id}` : id;
const week = "2026-09-W2";

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "review-live-"));
  db = path.join(root, "app.db");
  index = path.join(root, "index.db");
  store = new VaultStore(root);
  vi.stubEnv("VAULT_PATH", root);
  vi.stubEnv("APP_DB_PATH", db);
  vi.stubEnv("DATABASE_PATH", index);
  vi.stubEnv("AGENT_BACKEND", "mock");
  vi.stubEnv("REVIEW_AUTO", "off");
  await rebuildIndex(store, index);
});
afterEach(async () => {
  vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

it.each([
  ["life", "week", week], ["life", "month", "2026-09"], ["life", "year", "2026"],
  ["work", "week", week], ["work", "month", "2026-09"], ["work", "year", "2026"],
] as [Domain, ReviewKind, string][])("streams safe progress and prose before saved terminal for %s %s", async (domain, kind, id) => {
  await writeTemplate(store, kind, "# 复盘\n{{ai:总结本期}}", domain);
  const release = Promise.withResolvers<void>(), previewSeen = Promise.withResolvers<void>();
  vi.spyOn(getGateway(), "chat").mockImplementation(async function* (_session, _request, actualDomain, _signal, options) {
    expect(actualDomain).toBe(domain);
    options?.onProgress?.(activity);
    yield "完成阶段";
    await release.promise;
    yield "总结。";
  });
  const events: StreamEvent[] = [];
  const response = await generate(POST({ id, domain }));
  const receiving = readStreamEvents<{ content: string }>(response, event => {
    events.push(event);
    if (event.type === "text_delta" && event.text.includes("完成阶段")) previewSeen.resolve();
    if (event.type === "terminal") previewSeen.resolve();
  });
  try {
    await previewSeen.promise;
    expect(getDraft(db, key(id, domain))).toBeNull();
    expect(events.some(e => e.type === "activity" && e.activity.observedReasoningEvents === 100)).toBe(true);
  } finally { release.resolve(); }
  const terminal = await receiving;
  expect(terminal.status).toBe("success");
  expect(terminal.result?.content).toContain("完成阶段总结。");
  expect(getDraft(db, key(id, domain))?.content).toBe(terminal.result?.content);
  expect(getDraft(db, key(id, domain === "life" ? "work" : "life"))).toBeNull();
});

it("repairs a provisional section with an explicit replacement and canonical result", async () => {
  await writeTemplate(store, "week", "# 回顾\n{{ai:总结本周}}", "life");
  let n = 0;
  vi.spyOn(getGateway(), "chat").mockImplementation(async function* () { yield ++n === 1 ? "今天完成任务。" : "本周完成任务。"; });
  const events: StreamEvent[] = [];
  const terminal = await read(await generate(POST({ id: week, domain: "life" })), events);
  expect(events.some(e => e.type === "text_delta" && e.text.includes("今天"))).toBe(true);
  expect(events.some(e => e.type === "text_replace" && e.stage === "repair")).toBe(true);
  expect(terminal.result?.content).not.toContain("今天");
  expect(terminal.result?.content).toContain("本周完成任务。");
});

it("reader disconnect does not cancel model; reconnect replays one scoped run", async () => {
  await writeTemplate(store, "week", "# 回顾\n{{ai:总结本周}}", "life");
  const release = Promise.withResolvers<void>();
  const chat = vi.spyOn(getGateway(), "chat").mockImplementation(async function* () { yield "阶段一"; await release.promise; yield "阶段二"; });
  const first = await generate(POST({ id: week, domain: "life" }));
  const id = first.headers.get("x-workasis-review-run");
  const reader = first.body!.getReader();
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) throw new Error("ended before preview");
      if (new TextDecoder().decode(part.value).includes("阶段一")) break;
    }
    await reader.cancel();
    expect((await reviewData(week, "life")).generationRunId).toBe(id);
    const wrong = await generate(POST({ id: week, domain: "work", action: "resume", runId: id }));
    expect(wrong.status).toBe(409);
    const resumed = await generate(POST({ id: week, domain: "life", action: "resume", runId: id }));
    release.resolve();
    const events: StreamEvent[] = [];
    const terminal = await read(resumed, events);
    expect(events.some(e => e.type === "text_delta" && e.text.includes("阶段一"))).toBe(true);
    expect(terminal.result?.content).toContain("阶段一阶段二");
    expect(chat).toHaveBeenCalledTimes(1);
  } finally { release.resolve(); }
});

it("explicit scoped stop keeps old draft and rejects other-domain cancel", async () => {
  await writeTemplate(store, "week", "# 回顾\n{{ai:总结本周}}", "life");
  saveDraft(db, week, "week", "旧稿不能丢");
  const started = Promise.withResolvers<void>();
  vi.spyOn(getGateway(), "chat").mockImplementation(async function* (_session, _msg, _domain, signal, options) {
    expect(options?.cancelOnAbort).toBe(true);
    yield "不完整预览";
    started.resolve();
    await new Promise<void>(resolve => {
      if (signal?.aborted) resolve(); else signal?.addEventListener("abort", () => resolve(), { once: true });
    });
    signal?.throwIfAborted();
  });
  const response = await generate(POST({ id: week, domain: "life" }));
  const terminal = read(response);
  await started.promise;
  const runId = response.headers.get("x-workasis-review-run");
  expect((await generate(POST({ id: week, domain: "work", action: "cancel", runId }))).status).toBe(409);
  expect((await generate(POST({ id: week, domain: "life", action: "cancel", runId }))).status).toBe(200);
  expect((await terminal).status).toBe("cancelled");
  expect(getDraft(db, week)?.content).toBe("旧稿不能丢");
});

it("background generation is viewable but cannot be stopped by a reader", async () => {
  await writeTemplate(store, "week", "# 回顾\n{{ai:总结本周}}", "work");
  const started = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  vi.spyOn(getGateway(), "chat").mockImplementation(async function* () { started.resolve(); yield "自动生成"; await release.promise; yield "完成"; });
  enqueueVaultJob(db, store, { kind: "review-draft", target: week, domain: "work", version: "0" });
  const worker = processVaultJob(db);
  try {
    await started.promise;
    const status = await reviewData(week, "work");
    expect(status.generationRunOwner).toBe("background");
    const response = await generate(POST({ id: week, domain: "work", action: "resume", runId: status.generationRunId }));
    expect(response.headers.get("x-workasis-review-owner")).toBe("background");
    expect((await generate(POST({ id: week, domain: "work", action: "cancel", runId: status.generationRunId }))).status).toBe(409);
    release.resolve();
    expect((await read(response)).status).toBe("success");
    await worker;
    expect(getDraft(db, key(week, "work"))?.content).toContain("自动生成完成");
  } finally { release.resolve(); await worker; }
});

it("confirmation returns immediately; valid background suggestion taking longer than five seconds is retained", async () => {
  const started = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  vi.spyOn(getGateway(), "chat").mockImplementation(async function* (_session, _msg, domain, _signal, options) {
    expect(domain).toBe("work"); expect(options?.streamMode).toBe("structured");
    started.resolve(); await release.promise;
    yield JSON.stringify({ achievements: ["完成报告"], plans: ["整理下期任务"] });
  });
  const result = await confirm(new Request("http://test/api/review/confirm", {
    method: "POST", headers: { accept: "application/json", "content-type": "application/json" },
    body: JSON.stringify({ id: "2026", domain: "work", content: "# 2026年复盘\n完成研发工作。" }),
  }));
  expect(await result.json()).toEqual({ saved: true, suggestionPending: true });
  expect((await reviewData("2026", "work")).status).toBe("confirmed");
  vi.useFakeTimers();
  const worker = processVaultJob(db);
  try {
    await started.promise;
    await vi.advanceTimersByTimeAsync(6000);
    expect((await reviewData("2026", "work")).suggestionPending).toBe(true);
    release.resolve();
    await worker;
    const state = await reviewData("2026", "work");
    expect(state.suggestionPending).toBe(false);
    expect(state.suggestionStatus).toBe("done");
    expect(state.suggestion).toContain("完成报告");
    expect(state.suggestion).toContain("整理下期任务");
  } finally { release.resolve(); await worker; }
});

it("handles arbitrary UTF-8 byte fragmentation of the actual typed route response", async () => {
  await writeTemplate(store, "week", "# 回顾\n{{ai:总结本周}}", "life");
  vi.spyOn(getGateway(), "chat").mockImplementation(async function* () { yield "完成任务"; yield "🎉"; });
  const response = await generate(POST({ id: week, domain: "life" }));
  const fragmented = new Response(response.body!.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) { for (let index = 0; index < chunk.length; index++) controller.enqueue(chunk.slice(index, index + 1)); },
  })), { headers: response.headers });
  const terminal = await read(fragmented);
  expect(terminal.status).toBe("success");
  expect(terminal.result?.content).toContain("完成任务🎉");
});
