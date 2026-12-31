import { readStreamEvents, type StreamActivity } from "@/lib/agent/stream-events";

/** Client-only wire reader: keeps transport failures distinct from explicit model errors. */
export class ReviewGenerationError extends Error {
  constructor(message: string, readonly transport = false) { super(message); }
}
const interrupted = () => new ReviewGenerationError("生成连接中断。可重新生成，或稍后刷新查看草稿是否已保存。", true);

export async function consumeReviewGeneration(
  response: Response,
  onChunk: (text: string) => void,
  onPreview?: (delta: string | null) => void,
  options: { onReplace?: (text: string, stage?: string) => void; onActivity?: (activity: StreamActivity) => void; signal?: AbortSignal } = {},
): Promise<{ content: string; updatedAt?: string } | undefined> {
  if (response.headers.get("x-workasis-stream") === "1") {
    try {
      const terminal = await readStreamEvents<{ content: string; updatedAt?: string }>(response, event => {
        if (event.type === "text_delta") onPreview?.(event.text);
        if (event.type === "text_replace") options.onReplace?.(event.text, event.stage);
        if (event.type === "activity") options.onActivity?.(event.activity);
      }, options.signal);
      if (terminal.status !== "success") throw new ReviewGenerationError(terminal.error ?? "生成失败");
      if (typeof terminal.result?.content !== "string") throw interrupted();
      return terminal.result;
    } catch (error) {
      if (error instanceof ReviewGenerationError) throw error;
      throw interrupted();
    }
  }
  if (!response.body) throw interrupted();
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const events = response.headers.get("content-type")?.includes("text/event-stream");
  let pending = "";
  let completed = false;
  let result: { content: string; updatedAt?: string } | undefined;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      const text = decoder.decode(value, { stream: true });
      if (!events) { onChunk(text); continue; }
      pending += text;
      let end: number;
      while ((end = pending.indexOf("\n\n")) !== -1) {
        const frame = pending.slice(0, end);
        pending = pending.slice(end + 2);
        const type = /^event: (.+)$/m.exec(frame)?.[1];
        const data = /^data: (.*)$/m.exec(frame)?.[1];
        if (!type || data === undefined) continue; // heartbeat comment
        const payload: unknown = JSON.parse(data);
        if (type === "chunk" && typeof payload === "string") onChunk(payload);
        if (type === "preview" && (payload === null || typeof payload === "string")) onPreview?.(payload);
        if (type === "error") throw new ReviewGenerationError(`生成失败：${typeof payload === "string" ? payload : "模型服务暂不可用"}`);
        if (type === "done" && typeof payload === "object" && payload !== null && "content" in payload && typeof payload.content === "string") {
          completed = true;
          result = { content: payload.content, ...("updatedAt" in payload && typeof payload.updatedAt === "string" ? { updatedAt: payload.updatedAt } : {}) };
        }
      }
    }
    if (events && !completed) throw interrupted();
    return result;
  } catch (error) {
    if (error instanceof ReviewGenerationError) throw error;
    throw interrupted();
  } finally {
    if (!completed && events) void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
