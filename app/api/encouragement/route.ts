import dayjs from "dayjs";
import { VaultStore } from "@/lib/vault/store";
import { appDbPath, dbPath, vaultPath } from "@/lib/env";
import { streamDailyEncouragement, streamDailyEncouragementEvents } from "@/lib/agent/encouragement";
import { encodeStreamEvent } from "@/lib/agent/stream-events";

/** Typed SSE is opt-in. Legacy text/plain consumers remain compatible. */
export async function GET(request: Request) {
  const store = new VaultStore(vaultPath());
  const today = dayjs().format("YYYY-MM-DD");
  const typed = request.headers.get("x-workasis-stream") === "1";
  const headers = {
    "content-type": typed ? "text/event-stream; charset=utf-8" : "text/plain; charset=utf-8",
    "cache-control": "no-store, no-transform",
    "x-accel-buffering": "no",
    ...(typed ? { "x-workasis-stream": "1" } : {}),
  };
  const chunks = typed ? null : await streamDailyEncouragement(store, dbPath(), appDbPath(), today);
  const events = typed ? await streamDailyEncouragementEvents(store, dbPath(), appDbPath(), today) : null;
  if (!events && !chunks) {
    return new Response(typed ? encodeStreamEvent({ type: "terminal", status: "success", result: { text: "" } }) : "", { headers });
  }
  const encoder = new TextEncoder();
  let cancelled = false;
  let heartbeat: ReturnType<typeof setInterval> | undefined;
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (text: string) => { if (!cancelled) controller.enqueue(encoder.encode(text)); };
      if (typed) heartbeat = setInterval(() => send(": keep-alive\n\n"), 15_000);
      try {
        if (events) {
          for await (const event of events) {
            if (cancelled) break;
            send(encodeStreamEvent(event));
          }
        } else if (chunks) {
          for await (const chunk of chunks) {
            if (cancelled) break;
            send(chunk);
          }
        }
      } catch {
        if (typed) send(encodeStreamEvent({ type: "terminal", status: "error", error: "今日鼓励未生成完成，已保留默认文案。" }));
      } finally {
        clearInterval(heartbeat);
        if (!cancelled) controller.close();
      }
    },
    cancel() { cancelled = true; clearInterval(heartbeat); },
  });
  return new Response(stream, { headers });
}
