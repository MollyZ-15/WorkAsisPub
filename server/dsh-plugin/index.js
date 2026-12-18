/**
 * @workasis/dsh-tools — dsh 插件:把 WorkAsis 领域工具注册进原生 agent。
 *
 * 工具实现不在此进程:每次调用 POST 回 Next 应用写者
 * (/api/internal/agent-tools,共享密钥),单写者原则保持——原生侧
 * 拿不到模型凭据,也碰不到应用数据库。
 *
 * 审批:只读工具(query_stats)直接放行;写工具默认经 tools/pre-execute
 * 瀑布返回 ask,由官方 UI 的原生审批逐次确认(dsh-user-approval,
 * web profile 默认 policy=ask,无应答时 fail-closed 拒绝)。
 * 设 WORKASIS_DSH_WRITE_APPROVAL=allow 则写工具也直接放行,跳过审批。
 */
import z from "@deepseek-ai/schemastery";
import http from "node:http";
import { timingSafeEqual } from "node:crypto";
import { AsyncLocalStorage } from "node:async_hooks";
import { drainNativeWork } from "./drain.mjs";
import { defineTool } from "@deepseek-ai/dsh-tools";
import {
  TOOL_PREFIX,
  classifyApproval,
  createCallbackExecutor,
  fetchToolListing,
  toParameterSpec,
  assembleVaultRules,
  ensureDefaultWorkspace,
  guardVaultModelCall,
} from "./core.mjs";

export const name = "workasis-tools";
export const inject = ["tools", "systemPrompt", "workspaceRegistry", "llm", "agents", "jobs"];

export const Config = z.object({
  callbackUrl: z.string().required(),
  secret: z.string().required(),
});

export async function apply(ctx, config) {
  await ensureDefaultWorkspace(ctx.workspaceRegistry, process.env.WORKASIS_DEFAULT_WORKSPACE);
  const contextUrl = new URL("ai-context", config.callbackUrl).toString();
  const blockedSessions = new Set();
  const auxiliaryCalls = new Map();
  const executingTool = new AsyncLocalStorage();
  const startJob = ctx.jobs.start.bind(ctx.jobs);
  ctx.jobs.start = spec => {
    const sessionId = spec.owner?.session?.id;
    const admission = executingTool.getStore();
    if (!sessionId || blockedSessions.has(sessionId) || !admission?.active || admission.sessionId !== sessionId) throw new Error("WorkAsis job admission closed: a current tool lease is required");
    return startJob(spec);
  };
  ctx.effect(() => () => { ctx.jobs.start = startJob; });
  const operation = async body => {
    const response = await fetch(contextUrl, { method: "POST", headers: { "content-type": "application/json", "x-dsh-internal": config.secret }, body: JSON.stringify(body), signal: AbortSignal.timeout(5000) });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error ?? "Vault admission unavailable");
    return result;
  };
  ctx.on("tools/execute", async (exec, next) => {
    const sessionId = exec.agent?.session?.id;
    if (!sessionId) throw new Error("Vault tool execution requires session identity");
    const { lease } = await operation({ action: "acquire", sessionId, instance: process.env.WORKASIS_RUNTIME_INSTANCE });
    const admission = { sessionId, active: true };
    try { return await executingTool.run(admission, next); }
    finally { admission.active = false; await operation({ action: "release", lease }); }
  });
  const drainServer = http.createServer(async (req, res) => {
    const a = Buffer.from(String(req.headers["x-dsh-internal"] ?? ""));
    const b = Buffer.from(config.secret);
    if (!b.length || a.length !== b.length || !timingSafeEqual(a, b)) { res.writeHead(401).end(); return; }
    try {
      let raw = "";
      for await (const chunk of req) raw += chunk;
      const { sessions, all } = JSON.parse(raw);
      if (!Array.isArray(sessions) || !sessions.every(id => typeof id === "string")) throw new Error("Invalid sessions");
      for (const id of sessions) blockedSessions.add(id);
      await operation({ action: "block", sessions });
      for (const [controller, sessionId] of auxiliaryCalls) {
        if (all === true || sessions.includes(sessionId)) controller.abort();
      }
      await drainNativeWork(ctx, sessions, 8000, all === true);
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ ok: true }));
    } catch (error) { res.writeHead(409, { "content-type": "application/json" }).end(JSON.stringify({ error: error.message })); }
  });
  await new Promise((resolve, reject) => {
    drainServer.once("error", reject);
    drainServer.listen(Number(process.env.DSH_DRAIN_PORT ?? 3084), "127.0.0.1", resolve);
  });
  ctx.effect(() => () => drainServer.close());
  ctx.on("llm/stream", (options, next) => guardVaultModelCall(options, next, {
    contextUrl, secret: config.secret, stream: (request) => ctx.llm.stream(request), auxiliaryCalls,
  }));
  ctx.on("system-prompt/assemble", async (assembly, context, next) => {
    const result = await next();
    return assembleVaultRules(result, context, { contextUrl, secret: config.secret });
  });
  // 写工具默认逐次审批(原生 ask 流);WORKASIS_DSH_WRITE_APPROVAL=allow 时直接放行
  const writeVerdict = process.env.WORKASIS_DSH_WRITE_APPROVAL === "allow" ? "allow" : "ask";
  const execute = createCallbackExecutor({
    callbackUrl: config.callbackUrl,
    secret: config.secret,
  });

  const tools = await fetchToolListing({
    callbackUrl: config.callbackUrl,
    secret: config.secret,
  });
  if (tools.length === 0) {
    console.warn("[workasis-tools] 未拿到工具清单,本次启动不注册任何领域工具");
  }

  for (const tool of tools) {
    ctx.tools.register(
      defineTool({
        name: `${TOOL_PREFIX}${tool.name}`,
        description: `${tool.description}(写入 WorkAsis;调用即生效${writeVerdict === "allow" ? "" : ",需用户批准"})`,
        parameters: toParameterSpec(tool.parameters),
        output: {
          schema: { type: "object", additionalProperties: true },
          render: (_args, value) => [{ type: "text", text: JSON.stringify(value) }],
        },
        execute: (args, exec) => execute(tool.name, args, exec.agent?.session?.id),
        presentCall: (args) => ({
          card: "generic",
          title: `WorkAsis:${tool.name}`,
          kind: "other",
          rawInput: args,
        }),
      }),
    );
  }

  // 其余交回瀑布
  ctx.on("tools/pre-execute", (exec, next) => {
    const verdict = classifyApproval(exec.name, writeVerdict);
    if (verdict === "ask") return { kind: "ask", reason: "该操作将写入 WorkAsis 数据" };
    if (verdict === "allow") return { kind: "allow" };
    return next();
  });

  console.log(`[workasis-tools] 已注册 ${tools.length} 个领域工具(写工具${writeVerdict === "allow" ? "自动放行,无需审批" : "需逐次批准"})`);
}
