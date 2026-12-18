import { timingSafeEqual } from "node:crypto";
import path from "node:path";
import { appDbPath, vaultPath } from "@/lib/env";
import { agentTools, runAgentTool } from "@/lib/agent/tools";
import { getAiEnabled } from "@/lib/settings/ai";
import { acquireAiExecution, releaseAiExecution, vaultContext } from "@/lib/agent/vault-context";
import { findSessionDomain } from "@/lib/agent/store";
import type { Domain } from "@/lib/mode";

/**
 * 会话域(work-life-parity D8):work 会话只拿到 work 域的工具与数据根,
 * life-only 工具对它既不注册也不可执行。未知会话按 life(与历史行为一致)。
 */
function sessionDomain(sessionId: string | undefined): Domain {
  if (sessionId === undefined) return "life";
  return findSessionDomain(appDbPath(), sessionId) ?? "life";
}

/**
 * /api/internal/agent-tools — 领域工具的应用写者入口。
 * dsh 容器内的插件把原生 agent 的工具调用回调到这里,由 Next 单写者
 * 执行(原生侧拿不到凭据,也碰不到应用数据库)。只认 x-dsh-internal
 * 共享密钥;全局开关关闭时一律 403(执行被拦截,与代理黑名单一致)。
 *
 * GET  → 工具清单(name/description/parameters),供插件注册时同步
 * POST → 执行 { name, args },返回 { ok, result } 或 { ok:false, error }
 */
function authorized(request: Request): boolean {
  const secret = process.env.DSH_INTERNAL_SECRET ?? "";
  const presented = request.headers.get("x-dsh-internal") ?? "";
  const a = Buffer.from(presented);
  const b = Buffer.from(secret);
  return secret !== "" && a.length === b.length && timingSafeEqual(a, b);
}

export async function GET(request: Request) {
  if (!authorized(request)) return Response.json({ error: "unauthorized" }, { status: 401 });
  const sessionId = new URL(request.url).searchParams.get("sessionId") ?? undefined;
  return Response.json({
    tools: agentTools(sessionDomain(sessionId)).map((t) => ({
      name: t.name,
      description: t.description,
      parameters: t.parameters,
    })),
  });
}

export async function POST(request: Request) {
  if (!authorized(request)) return Response.json({ error: "unauthorized" }, { status: 401 });
  if (!getAiEnabled(appDbPath())) {
    return Response.json({ error: "AI 已全局关闭,执行被拦截" }, { status: 403 });
  }
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "请求体须为 JSON" }, { status: 400 });
  }
  const { name, args, sessionId } = (body ?? {}) as Record<string, unknown>;
  if (typeof name !== "string" || name === "") {
    return Response.json({ error: "字段 name 须为非空字符串" }, { status: 400 });
  }
  if (typeof sessionId !== "string") return Response.json({ error: "AI sessionId required" }, { status: 409 });
  let lease: string;
  try {
    if (vaultContext(appDbPath()).root !== path.resolve(vaultPath())) throw new Error("当前目录 AI 尚未初始化，请重新保存数据位置");
    lease = acquireAiExecution(appDbPath(), sessionId, "next-write");
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : String(error) }, { status: 409 });
  }
  try {
    const result = await runAgentTool(
      name,
      typeof args === "object" && args !== null ? (args as Record<string, unknown>) : {},
      sessionDomain(sessionId),
    );
    return Response.json({ ok: true, result });
  } catch (error) {
    return Response.json(
      { ok: false, error: error instanceof Error ? error.message : String(error) },
      { status: 200 },
    );
  } finally { releaseAiExecution(appDbPath(), lease); }
}
