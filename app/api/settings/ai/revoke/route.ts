import { auth } from "@/auth";
import { appDbPath } from "@/lib/env";
import { bumpAiEpoch } from "@/lib/settings/ai";

/**
 * POST /api/settings/ai/revoke — 撤销纪元 +1。
 * 代理轮询发现纪元变化即掐断全部已建立的 dsh 连接(含 WebSocket),
 * 新请求在会话重新认证前一律拒绝。退出登录时应同时调用。
 */
export async function POST() {
  const session = await auth();
  if (session === null) return Response.json({ error: "unauthorized" }, { status: 401 });
  const epoch = bumpAiEpoch(appDbPath());
  return Response.json({ ok: true, epoch });
}
