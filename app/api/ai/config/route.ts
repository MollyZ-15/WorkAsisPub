import { desktopSdkEnabled, desktopSdkConfiguration } from "@/lib/agent/desktop-sdk";
import { auth } from "@/auth";
import { ensureAIRuntime } from "@/lib/agent/ai-runtime";
import { dshProxyOrigin } from "@/lib/agent/dsh-origin";
import { appDbPath } from "@/lib/env";
import { getAiEnabled } from "@/lib/settings/ai";
import { vaultContext } from "@/lib/agent/vault-context";

/**
 * GET /api/ai/config — 前端嵌入 dsh 官方 UI 所需的运行时配置。
 * proxyOrigin 始终为客户端同源的 /dsh/，由统一入口分流 HTTP 和 WebSocket。
 * ready 语义 = 认证代理 /healthz 能摸到上游 dsh web(不再只是 TCP 通)。
 * 本接口经 ensureAIRuntime 惰性重拉(单飞+退避+熔断),悬浮球轮询即重试。
 */
export async function GET(request: Request) {
  const session = await auth();
  if (session === null) return Response.json({ error: "unauthorized" }, { status: 401 });
  const enabled = getAiEnabled(appDbPath());
  if (desktopSdkEnabled()) return Response.json({enabled,ready:enabled && desktopSdkConfiguration().configured,desktopSdk:desktopSdkConfiguration(),aiSetup:vaultContext(appDbPath())});
  // request.url 在反代/容器里可能是监听地址而非客户端所用地址,Host 以转发头为准
  const url = new URL(request.url);
  const proto = request.headers.get("x-forwarded-proto") ?? url.protocol.replace(/:$/, "");
  const hostHeader =
    request.headers.get("x-forwarded-host") ?? request.headers.get("host") ?? url.host;
  const proxyOrigin = dshProxyOrigin({
    requestHost: hostHeader,
    requestProto: proto,
  });
  const runtime = await ensureAIRuntime();
  const aiSetup = vaultContext(appDbPath());
  return Response.json({ enabled, proxyOrigin, ready: runtime.status === "ready", aiSetup, runtime });
}
