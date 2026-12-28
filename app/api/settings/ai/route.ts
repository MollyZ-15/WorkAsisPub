import { desktopSdkEnabled, desktopSdkConfiguration, configureDesktopSdk, cancelDesktopSdk, initializeDesktopSdkCredentials } from "@/lib/agent/desktop-sdk";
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
  if(desktopSdkEnabled()) await initializeDesktopSdkCredentials();
  return Response.json({ enabled: getAiEnabled(appDbPath()), ...(desktopSdkEnabled() ? {desktopSdk: desktopSdkConfiguration()} : {}) });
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
  const requestBody = body as Record<string, unknown> | null;
  if (desktopSdkEnabled() && requestBody?.sdkConfiguration === true) {
    if (typeof requestBody.key !== "string" || typeof requestBody.model !== "string") return Response.json({error:"无效配置"}, {status:400});
    if(!requestBody.key.trim()) setAiEnabled(appDbPath(),false);
    try { await configureDesktopSdk(requestBody.key, requestBody.model, requestBody.remember === true); } catch { return Response.json({error:"本机 AI 配置或加密存储失败，原凭据未覆盖"}, {status:400}); }
    if(!desktopSdkConfiguration().configured) setAiEnabled(appDbPath(),false);
    return Response.json({ok:true,enabled:getAiEnabled(appDbPath()),desktopSdk:desktopSdkConfiguration()});
  }
  const enabled = requestBody?.enabled;
  if (typeof enabled !== "boolean") {
    return Response.json({ error: "字段 enabled 须为布尔值" }, { status: 400 });
  }
  if (desktopSdkEnabled() && enabled && !desktopSdkConfiguration().configured) return Response.json({error:"请先配置 API Key"}, {status:400});
  setAiEnabled(appDbPath(), enabled);
  if (desktopSdkEnabled() && !enabled) await cancelDesktopSdk();
  // 拨开开关的瞬间即拉起运行时(单飞,不阻塞响应;悬浮球轮询接管后续状态)
  if (enabled) void ensureAIRuntime().catch(() => {});
  return Response.json({ ok: true, enabled });
}
