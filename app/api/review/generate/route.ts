import dayjs from "dayjs";
import { VaultStore } from "@/lib/vault/store";
import { appDbPath, dbPath, vaultPath } from "@/lib/env";
import { reviewKindOf } from "@/lib/review/data";
import { streamReview } from "@/lib/review/generate";
import { getDraft } from "@/lib/review/store";
import { getAiEnabled } from "@/lib/settings/ai";
import { cancelReviewRun, findReviewRun, reviewRunResponse, startReviewRun } from "@/lib/review/live-run";
import { parseDomainFilter } from "@/lib/mode";

/**
 * POST /api/review/generate { id } — 手动生成/让 AI 重写(覆盖现有草稿)。
 * SSE clients see provisional model deltas, validated chunks, then the saved draft.
 * The legacy plain text stream only contains validated chunks.
 */
export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "请求体须为 JSON" }, { status: 400 });
  }
  const { id, domain: rawDomain, action, runId } = (body ?? {}) as Record<string, unknown>;
  if (typeof id !== "string" || reviewKindOf(id) === null) {
    return Response.json({ error: "非法的复盘 id" }, { status: 400 });
  }
  const domain = parseDomainFilter(rawDomain);
  if (domain === null || domain === "all")
    return Response.json({ error: "Invalid domain" }, { status: 400 });
  const appDb = appDbPath();
  if ((process.env.AGENT_BACKEND ?? "mock") !== "mock" && !getAiEnabled(appDb)) {
    return Response.json({ error: "AI 已全局关闭,可在设置中心开启" }, { status: 403 });
  }
  const store = new VaultStore(vaultPath());
  // New clients explicitly negotiate the shared event contract. Legacy SSE and
  // text/plain retain their existing wire format and request-scoped cancellation.
  if (action === "cancel" || action === "resume" || request.headers.get("x-workasis-stream") === "1") {
    const existing = typeof runId === "string" ? findReviewRun(store, appDb, id, domain, runId) : undefined;
    if (action === "cancel") {
      return existing && cancelReviewRun(existing)
        ? Response.json({ cancelled: true })
        : Response.json({ error: "该生成任务已结束或不属于手动生成" }, { status: 409 });
    }
    if (action === "resume") return existing ? reviewRunResponse(existing, request.signal)
      : Response.json({ error: "生成任务已结束，请刷新查看草稿" }, { status: 409 });
    return reviewRunResponse(startReviewRun(store, dbPath(), appDb, id, dayjs().format("YYYY-MM-DD"), domain, "manual"), request.signal);
  }
  const events = request.headers.get("accept")?.includes("text/event-stream") ?? false;
  const cancellation = new AbortController();
  const signal = AbortSignal.any([request.signal, cancellation.signal]);
  let sendPreview: ((delta: string | null) => void) | undefined;
  const gen = streamReview(
    new VaultStore(vaultPath()),
    dbPath(),
    appDb,
    id,
    dayjs().format("YYYY-MM-DD"),
    domain,
    { signal, preview: events ? (delta) => sendPreview?.(delta) : undefined },
  );
  let first: IteratorResult<string, string> | undefined;
  if (!events) {
    try {
      first = await gen.next();
    } catch (err) {
      return Response.json(
        { error: `生成失败:${err instanceof Error ? err.message : String(err)}` },
        { status: 503 }
      );
    }
  }
  const encoder = new TextEncoder();
  let cancelled = false;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const enqueue = (text: string) => {
        if (!signal.aborted) controller.enqueue(encoder.encode(text));
      };
      const send = (type: string, value: unknown) => {
        enqueue(`event: ${type}\ndata: ${JSON.stringify(value)}\n\n`);
      };
      const heartbeat = events ? setInterval(() => enqueue(": keep-alive\n\n"), 15_000) : undefined;
      if (events) {
        enqueue(": started\n\n");
        sendPreview = (delta) => send("preview", delta);
      }
      void (async () => {
        try {
          let step = first ?? await gen.next();
          while (!step.done && !signal.aborted) {
            if (events) send("chunk", step.value);
            else enqueue(step.value);
            step = await gen.next();
          }
          if (step.done && !signal.aborted && events) {
            const saved = getDraft(appDb, domain === "work" ? `work:${id}` : id);
            send("done", { content: step.value, updatedAt: saved?.updatedAt });
          }
        } catch (err) {
          if (!signal.aborted) {
            const message = err instanceof Error ? err.message : String(err);
            if (events) send("error", message);
            else enqueue(`\n\n> ⚠️ 生成中断:${message}`);
          }
        } finally {
          clearInterval(heartbeat);
          if (!cancelled) controller.close();
          await gen.return("");
        }
      })();
    },
    cancel() {
      cancelled = true;
      cancellation.abort();
    },
  });
  return new Response(stream, {
    headers: {
      "content-type": events ? "text/event-stream; charset=utf-8" : "text/plain; charset=utf-8",
      "cache-control": "no-store, no-transform",
      "x-accel-buffering": "no",
    },
  });
}
