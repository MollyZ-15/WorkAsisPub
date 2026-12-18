import { auth } from "@/auth";
import { ensureAIRuntime, retryAIRuntime } from "@/lib/agent/ai-runtime";

/**
 * POST /api/ai/start — 点击 AI 悬浮按钮 / 设置页重试时调用。
 * 幂等单飞:开关开且运行时已健康则直接返回;否则拉起/认领/收割重拉。
 * body { retry: true } 时复位熔断并强制重试。
 */
export async function POST(request: Request) {
  const session = await auth();
  if (session === null) return Response.json({ error: "unauthorized" }, { status: 401 });
  const body = (await request.json().catch(() => ({}))) as { retry?: unknown };
  const state = body?.retry === true ? await retryAIRuntime() : await ensureAIRuntime();
  return Response.json({ ready: state.status === "ready", runtime: state });
}
