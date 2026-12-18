import { auth } from "@/auth";
import { cancelNativeExecutions } from "@/lib/agent/vault-switch";
import { blockAiSessions } from "@/lib/agent/vault-context";
import { appDbPath } from "@/lib/env";

export async function POST(request: Request) {
  if (await auth() === null) return Response.json({ error: "unauthorized" }, { status: 401 });
  const body = await request.json().catch(() => null);
  if (typeof body?.sessionId !== "string" || !body.sessionId) return Response.json({ error: "sessionId required" }, { status: 400 });
  try {
    blockAiSessions(appDbPath(), [body.sessionId]);
    await cancelNativeExecutions(body.sessionId);
    return Response.json({ ok: true });
  } catch (error) {
    return Response.json({ error: `取消失败，窗口未关闭：${error instanceof Error ? error.message : String(error)}` }, { status: 502 });
  }
}
