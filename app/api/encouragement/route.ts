import dayjs from "dayjs";
import { VaultStore } from "@/lib/vault/store";
import { appDbPath, dbPath, vaultPath } from "@/lib/env";
import { streamDailyEncouragement } from "@/lib/agent/encouragement";

/**
 * GET /api/encouragement — 今日鼓励 AI 文案,text/plain 流式。
 * 缓存命中单 chunk 即到;未命中逐 delta;AI 关闭/mock/失败 → 空流,
 * 客户端保留服务端渲染的规则模板。
 */
export async function GET() {
  const store = new VaultStore(vaultPath());
  const today = dayjs().format("YYYY-MM-DD");
  const headers = {
    "content-type": "text/plain; charset=utf-8",
    "cache-control": "no-store",
  };
  const chunks = await streamDailyEncouragement(store, dbPath(), appDbPath(), today);
  if (chunks === null) return new Response("", { headers });
  const encoder = new TextEncoder();
  let cancelled = false;
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      try {
        for await (const chunk of chunks) {
          if (cancelled) break;
          controller.enqueue(encoder.encode(chunk));
        }
      } catch {
        // 降级为空流,客户端保留规则模板
      } finally {
        if (!cancelled) controller.close();
      }
    },
    cancel() { cancelled = true; },
  });
  return new Response(stream, { headers });
}
