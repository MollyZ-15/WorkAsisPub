import { timingSafeEqual } from "node:crypto";
import path from "node:path";
import { appDbPath, vaultPath } from "@/lib/env";
import { isDomain, type Domain } from "@/lib/mode";
import { getAiEnabled } from "@/lib/settings/ai";
import { domainRules } from "@/lib/agent/rules";
import { acquireAiExecution, assertAiSession, bindAiSession, blockAiSessions, releaseAiExecution, sessionDomain, vaultContext } from "@/lib/agent/vault-context";

function authorized(request: Request) {
  const secret = process.env.DSH_INTERNAL_SECRET ?? "";
  const a = Buffer.from(request.headers.get("x-dsh-internal") ?? "");
  const b = Buffer.from(secret);
  return secret !== "" && a.length === b.length && timingSafeEqual(a, b);
}
function activeDb() {
  const db = appDbPath();
  if (!getAiEnabled(db)) throw new Error("AI 已全局关闭");
  if (vaultContext(db).root !== path.resolve(vaultPath())) throw new Error("当前目录 AI 尚未初始化，请重新保存数据位置");
  return db;
}

export async function GET(request: Request) {
  if (!authorized(request)) return Response.json({ error: "unauthorized" }, { status: 401 });
  try {
    const db = activeDb();
    const session = new URL(request.url).searchParams.get("sessionId");
    if (!session) throw new Error("sessionId required");
    const state = assertAiSession(db, session);
    // 规则按会话的归属取：生活会话读不到 Work/ 下任何内容，工作会话读不到生活侧文件。
    const domain = sessionDomain(db, session);
    return Response.json(
      { generation: state.generation, domain, rules: await domainRules(state.root, domain) },
      { headers: { "cache-control": "no-store" } },
    );
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : String(error) }, { status: 409 });
  }
}

export async function POST(request: Request) {
  if (!authorized(request)) return Response.json({ error: "unauthorized" }, { status: 401 });
  try {
    const { action, sessionId, lease, instance, sessions, domain, inheritFrom } = await request.json();
    // 归属只在建会话时落一次。取值非法宁可报错，也不静默标成 Life——
    // 标错方向的后果是把工作会话的上下文喂成生活规则。
    if (domain !== undefined && !isDomain(domain)) {
      return Response.json({ error: "Invalid session domain" }, { status: 400 });
    }
    if (inheritFrom !== undefined && typeof inheritFrom !== "string") {
      return Response.json({ error: "Invalid session domain source" }, { status: 400 });
    }
    if (action === "block" && Array.isArray(sessions) && sessions.every(id => typeof id === "string")) {
      blockAiSessions(appDbPath(), sessions);
    } else if (action === "release" && typeof lease === "string") {
      releaseAiExecution(appDbPath(), lease);
    } else if (action === "bind" && typeof lease === "string" && typeof sessionId === "string") {
      bindAiSession(activeDb(), lease, sessionId, {
        ...(domain !== undefined ? { domain: domain as Domain } : {}),
        ...(inheritFrom !== undefined ? { inheritFrom: inheritFrom as string } : {}),
      });
    } else if (action === "acquire" && (sessionId === undefined || typeof sessionId === "string")) {
      const db = activeDb();
      const lease = acquireAiExecution(db, sessionId, typeof instance === "string" && instance !== "next-write" ? instance : undefined);
      const { generation, root } = vaultContext(db);
      return Response.json({ lease, generation, root });
    } else return Response.json({ error: "Invalid execution operation" }, { status: 400 });
    return Response.json({ ok: true });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : String(error) }, { status: 409 });
  }
}
