import { desktopSdkEnabled, desktopSdkConfiguration } from "@/lib/agent/desktop-sdk";
import { getGateway } from "@/lib/agent/gateway";
import { randomUUID } from "node:crypto";
import { auth } from "@/auth";
import { deleteSessionById, getNativeClient } from "@/lib/agent/native";

/**
 * GET /api/ai/health — 显式连接测试(全局开关关闭时也可用)。
 * 先校验原生默认 provider 可路由,再真跑一次最小对话(试运行):
 * catalog 可路由 ≠ 能对话(provider 配额耗尽时聊天仍 403),
 * 试运行断言真实输出后才报 ok;临时会话结束即删(best-effort)。
 */
export async function GET() {
  const session = await auth();
  if (session === null) return Response.json({ error: "unauthorized" }, { status: 401 });
  if (desktopSdkEnabled()) {
    const config=desktopSdkConfiguration();
    try {
      let text="";
      for await (const chunk of getGateway().chat(`health:${randomUUID()}`,"只回复 ok，不读取任何资料", "life",AbortSignal.timeout(30000))) text+=chunk;
      if (!text.trim()) throw new Error("无输出");
      return Response.json({ok:true,provider:"deepseek-official",model:config.model,failures:[]});
    } catch { return Response.json({ok:false,failures:["模型试运行失败：检查是否开启 AI、凭据和公司许可的网络设置"]},{status:503}); }
  }
  const client = getNativeClient();
  const health = await client.health();
  if (!health.ok) return Response.json(health, { status: 503 });
  let canarySession: string | null = null;
  try {
    canarySession = await client.createSession();
    // Current DSH list summaries omit turn counts and outlines. Verify actual output.
    let hasText = false;
    for await (const chunk of client.runTurnStreaming(canarySession, "只回复 ok", { timeoutMs: 30_000 })) {
      if (chunk.trim()) hasText = true;
    }
    if (!hasText) throw new Error("试运行无输出");
    return Response.json({
      ok: true,
      provider: health.provider,
      model: health.model,
      failures: [],
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return Response.json(
      { ok: false, provider: health.provider, model: health.model, failures: [`试运行失败: ${message}`] },
      { status: 503 },
    );
  } finally {
    if (canarySession !== null) await deleteSessionById(canarySession).catch(() => {});
  }
}
