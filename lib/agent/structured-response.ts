import { encodeStreamEvent, type StreamEvent } from "./stream-events";
import type { StructuredEmitter, StructuredOptions } from "./structured-consumer";
export const wantsStructuredStream = (request: Request) =>
  request.headers.get("accept")?.includes("text/event-stream") === true;
export function structuredResponse<T, P = never>(request: Request,
    run: (options: StructuredOptions, emit: StructuredEmitter<P>) => Promise<T>,
    safeError: string): Response {
  const controller = new AbortController();
  const cancel = () => controller.abort();
  const encoder = new TextEncoder();
  return new Response(new ReadableStream<Uint8Array>({
    start(stream) {
      if (request.signal.aborted) cancel();
      request.signal.addEventListener("abort", cancel, { once: true });
      const send = (event: StreamEvent<T, P>) => {
        if (!controller.signal.aborted) stream.enqueue(encoder.encode(encodeStreamEvent(event)));
      };
      Promise.resolve().then(() => {
        controller.signal.throwIfAborted();
        return run({ signal: controller.signal, onProgress: activity => send({ type: "activity", activity: {
          phase: activity.phase, event: activity.event, elapsedMs: activity.elapsedMs,
          observedTextChars: activity.observedTextChars, observedReasoningEvents: activity.observedReasoningEvents,
          observedToolEvents: activity.observedToolEvents, lastObservedAt: activity.lastObservedAt, running: activity.running,
        } }) }, send);
      }).then(result => send({ type: "terminal", status: "success", result }), () => {
        send({ type: "terminal", status: "error", error: safeError });
      }).finally(() => {
        request.signal.removeEventListener("abort", cancel);
        try { stream.close(); } catch { /* Reader cancelled. */ }
      });
    },
    cancel() { cancel(); },
  }), { headers: { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-cache, no-transform", "x-accel-buffering": "no" } });
}
