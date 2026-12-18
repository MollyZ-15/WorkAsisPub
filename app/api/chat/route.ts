import { appDbPath } from "@/lib/env";
import { getGateway } from "@/lib/agent/gateway";
import { agentTools } from "@/lib/agent/tools";
import { appendMessage, findSessionDomain, listMessages } from "@/lib/agent/store";
import { isDomain, parseDomainFilter } from "@/lib/mode";
import { getAiEnabled } from "@/lib/settings/ai";

const SESSION_RE = /^[\w-]{1,64}$/;

function badRequest(message: string): Response {
  return Response.json({ error: message }, { status: 400 });
}

function resolveSessionId(request: Request): string | null {
  const url = new URL(request.url);
  const id = url.searchParams.get("sessionId") ?? "default";
  return SESSION_RE.test(id) ? id : null;
}

/**
 * GET /api/chat?sessionId=&domain= — 会话历史（打开聊天面板时恢复）。
 *
 * 跨归属取不到：生活模式读不到工作会话的历史，反之亦然。缺省 life——
 * 没显式表态的调用方都是生活侧，漏出工作内容才是事故（见 `parseDomainFilter`）。
 */
export async function GET(request: Request) {
  const sessionId = resolveSessionId(request);
  if (sessionId === null) return badRequest("sessionId 非法");
  const domain = parseDomainFilter(new URL(request.url).searchParams.get("domain"));
  if (domain === null) return badRequest("domain 须为 life/work/all");
  const db = appDbPath();
  const owner = findSessionDomain(db, sessionId);
  // 尚无消息的会话照旧返回空历史；已存在的会话跨域才挡。
  if (domain !== "all" && owner !== null && owner !== domain) {
    return Response.json({ error: "会话不存在" }, { status: 404 });
  }
  return Response.json({ sessionId, messages: listMessages(db, sessionId) });
}

/**
 * POST /api/chat — 发消息，流式返回 assistant 回复（text/plain 增量）。
 * Agent 后端未接入/不可用时返回 503：聊天页降级为错误提示 + 重试，
 * 其余页面不受影响。
 */
export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return badRequest("请求体须为 JSON");
  }
  if (typeof body !== "object" || body === null) {
    return badRequest("请求体须为 JSON 对象");
  }
  const { sessionId: rawSession, message, domain: rawDomain } = body as Record<string, unknown>;
  const sessionId = rawSession === undefined ? "default" : rawSession;
  if (typeof sessionId !== "string" || !SESSION_RE.test(sessionId)) {
    return badRequest("sessionId 非法");
  }
  if (typeof message !== "string" || message.trim() === "") {
    return badRequest("message 不能为空");
  }
  // 发起入口决定归属。这里不接受 "all"：会话只能属于某一个模式。
  if (rawDomain !== undefined && !isDomain(rawDomain)) {
    return badRequest("domain 须为 life/work");
  }
  const entryDomain = isDomain(rawDomain) ? rawDomain : "life";

  // 全局开关第二道检查(第一道在 dsh 认证代理):关闭时拒绝新执行
  if (!getAiEnabled(appDbPath())) {
    return Response.json({ error: "AI 已全局关闭,可在设置中心开启" }, { status: 403 });
  }

  let gateway;
  try {
    gateway = getGateway();
    gateway.registerTools(agentTools());
  } catch (err) {
    return Response.json(
      { error: `Agent 后端不可用：${err instanceof Error ? err.message : String(err)}` },
      { status: 503 }
    );
  }

  // 已存在的会话用已记下的归属（发起入口定的，之后不改）；新会话用本次入口。
  // 模型调用按**会话**的归属走，所以这里先定归属再发起——中途换模式说话，
  // 读的仍是这个会话原本那一域的规则。
  const db = appDbPath();
  const domain = findSessionDomain(db, sessionId) ?? entryDomain;

  let stream: AsyncIterable<string>;
  try {
    stream = gateway.chat(sessionId, message.trim(), domain);
  } catch (err) {
    return Response.json(
      { error: `Agent 后端不可用：${err instanceof Error ? err.message : String(err)}` },
      { status: 503 }
    );
  }

  appendMessage(db, sessionId, "user", message.trim(), domain);

  const encoder = new TextEncoder();
  const body2 = new ReadableStream<Uint8Array>({
    async start(controller) {
      let full = "";
      try {
        for await (const chunk of stream) {
          full += chunk;
          controller.enqueue(encoder.encode(chunk));
        }
      } catch {
        // 后端流中断：已输出的部分保留，落盘时标注
        full += "\n\n[回复中断]";
      } finally {
        controller.close();
        appendMessage(db, sessionId, "assistant", full);
      }
    },
  });
  return new Response(body2, {
    headers: {
      "content-type": "text/plain; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}
