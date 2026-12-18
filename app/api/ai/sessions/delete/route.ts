import { auth } from "@/auth";
import { deleteSessionById } from "@/lib/agent/native";
import { DshNativeError } from "@/lib/agent/dsh-native";

/**
 * POST /api/ai/sessions/delete — 永久删除一个原生会话及其 fork/子代理后代。
 * 先停写入方(取消运行中会话),再移除原生持久化目录;派生索引自动对账。
 * 不触碰已完成的领域写入与备份。关闭全局开关时仍允许(属历史管理,非执行)。
 */
export async function POST(request: Request) {
  const session = await auth();
  if (session === null) return Response.json({ error: "unauthorized" }, { status: 401 });
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "请求体须为 JSON" }, { status: 400 });
  }
  const sessionId = (body as Record<string, unknown> | null)?.sessionId;
  if (typeof sessionId !== "string" || sessionId === "") {
    return Response.json({ error: "字段 sessionId 须为非空字符串" }, { status: 400 });
  }
  try {
    const result = await deleteSessionById(sessionId);
    return Response.json(result);
  } catch (error) {
    if (error instanceof DshNativeError && error.message === "unknown session") {
      return Response.json({ error: "会话不存在" }, { status: 404 });
    }
    return Response.json(
      { error: error instanceof Error ? error.message : "删除失败" },
      { status: 502 },
    );
  }
}
