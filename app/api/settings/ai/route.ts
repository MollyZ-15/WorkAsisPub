import { auth } from "@/auth";
import { ensureAIRuntime } from "@/lib/agent/ai-runtime";
import { appDbPath } from "@/lib/env";
import { getAiEnabled, setAiEnabled } from "@/lib/settings/ai";

/**
 * GET/POST /api/settings/ai — AI 全局开关(默认关)。
 * 关闭时:手动功能与数据保留,浮窗入口隐藏,代理拒绝新执行;
 * 原生设置与连接测试仍可用。
 */
export async function GET() {
  const session = await auth();
  if (session === null) return Response.json({ error: "unauthorized" }, { status: 401 });
  return Response.json({ enabled: getAiEnabled(appDbPath()) });
}

export async function POST(request: Request) {
  const session = await auth();
  if (session === null) return Response.json({ error: "unauthorized" }, { status: 401 });
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "请求体须为 JSON" }, { status: 400 });
  }
  const enabled = (body as Record<string, unknown> | null)?.enabled;
  if (typeof enabled !== "boolean") {
    return Response.json({ error: "字段 enabled 须为布尔值" }, { status: 400 });
  }
  setAiEnabled(appDbPath(), enabled);
  // 拨开开关的瞬间即拉起运行时(单飞,不阻塞响应;悬浮球轮询接管后续状态)
  if (enabled) void ensureAIRuntime().catch(() => {});
  return Response.json({ ok: true, enabled });
}
