import { desktopSdkEnabled, desktopSdkConfiguration, initializeDesktopSdkCredentials, testDesktopSdkConnection } from "@/lib/agent/desktop-sdk";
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
    return Response.json({ok:false,failures:["请在设置中点击连接测试"]},{status:405,headers:{Allow:"POST"}});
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

/** Desktop setup probe only runs on explicit POST; the server supplies the
 * fixed canary and an empty history. GET, prefetch and normal chats cannot use it. */
export async function POST(request: Request) {
  if (await auth() === null) return Response.json({error:"unauthorized"},{status:401});
  if (!desktopSdkEnabled()) return Response.json({ok:false,failures:["此接口仅用于桌面 AI"]},{status:405,headers:{Allow:"GET"}});
  await initializeDesktopSdkCredentials();
  if (!desktopSdkConfiguration().configured) return Response.json({ok:false,failures:["请先配置 API Key"]},{status:400});
  try {
    const {model} = await testDesktopSdkConnection(AbortSignal.any([request.signal, AbortSignal.timeout(30_000)]));
    return Response.json({ok:true,provider:"deepseek-official",model,failures:[]});
  } catch {
    return Response.json({ok:false,failures:["连接测试未通过：请检查 API Key、模型额度及公司许可网络设置。测试没有发送本地任务资料。"]},{status:503});
  }
}
