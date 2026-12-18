/**
 * workasis-tools 插件纯逻辑核心(不依赖 dsh 包,可单测):
 * - 工具名加 workasis_ 前缀注册,避免与内建冲突、便于审批分类
 * - JSON Schema → dsh ParameterSchemaSpec 转换
 * - 审批分类:只读工具放行,写工具走原生 ask(官方 UI 里逐次确认)
 * - 回调执行器:POST 到 Next 应用写者(/api/internal/agent-tools)
 */

export const TOOL_PREFIX = "workasis_";

/** Seed an empty registry without changing existing workspace/session selection. */
export async function ensureDefaultWorkspace(registry, workspace) {
  if (workspace && registry.list().length === 0) {
    await registry.create(workspace);
  }
}

/** Fetch on every model step: workspace rules and cached previous-vault rules are not authoritative. */
export async function assembleVaultRules(assembly, context, { contextUrl, secret, fetchImpl = fetch }) {
  const sessionId = context.agent?.session?.id;
  if (!sessionId) return assembly; // diagnostic assembly, not model execution
  const url = new URL(contextUrl);
  url.searchParams.set("sessionId", sessionId);
  const response = await fetchImpl(url.toString(), {
    headers: { "x-dsh-internal": secret }, signal: AbortSignal.timeout(5000),
  });
  const body = await response.json();
  if (!response.ok || typeof body.rules !== "string" || !body.rules.trim()) throw new Error(body.error ?? "Current vault rules unavailable");
  // Variable substitution is non-recursive, so personal rule text is never parsed as a prompt template.
  assembly.variables.workasis_vault_rules = body.rules;
  assembly.sections.push({ name: "workasis:vault", text: "{{workasis_vault_rules}}" });
  return assembly;
}

/**
 * Complete-prompt presets can discard assembly additions. Check the immutable wire request.
 * @param {any} options
 * @param {() => AsyncIterable<any>} next
 * @param {{contextUrl: string, secret: string, fetchImpl?: typeof fetch, stream?: (request: any) => AsyncIterable<any>}} config
 */
export async function* guardVaultModelCall(options, next, { contextUrl, secret, fetchImpl = fetch, stream = undefined, auxiliaryCalls = undefined }) {
  if (!options.sessionId) {
    if (options.purpose) throw new Error("Vault model call requires a session identity");
    yield* next(); // Explicit provider connection tests carry no session data.
    return;
  }
  async function operation(body) {
    const response = await fetchImpl(contextUrl, {
      method: "POST", headers: { "content-type": "application/json", "x-dsh-internal": secret },
      body: JSON.stringify(body), signal: AbortSignal.timeout(5000),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error ?? "Vault model admission failed");
    return result;
  }
  const { lease } = await operation({ action: "acquire", sessionId: options.sessionId, instance: process.env.WORKASIS_RUNTIME_INSTANCE });
  try {
    const url = new URL(contextUrl);
    url.searchParams.set("sessionId", options.sessionId);
    const response = await fetchImpl(url.toString(), {
      headers: { "x-dsh-internal": secret }, signal: AbortSignal.timeout(5000),
    });
    const body = await response.json();
    if (!response.ok || typeof body.rules !== "string" || !body.rules.trim()) throw new Error("Current vault rules unavailable");
    // Loop requests carry the system prompt in messages[0] (system/message derived),
    // not in options.system. Check the effective prompt the model will actually see.
    const firstMessage = Array.isArray(options.messages) ? options.messages[0] : undefined;
    const effectiveSystem = firstMessage?.role === "system"
      ? (typeof firstMessage.content === "string" ? firstMessage.content : firstMessage.content?.map((c) => c?.text ?? "").join(""))
      : options.system ?? "";
    if (!effectiveSystem.includes(body.rules)) {
      if (stream) {
        // Auxiliary requests are not loop reconstructions; preserve the frozen original.
        // Background sessions may persist stale rules; re-enter with current rules
        // injected into the effective system prompt (messages[0] or options.system).
        const controller = new AbortController();
        auxiliaryCalls?.set(controller, options.sessionId);
        try {
          const healed = healRequest(options, body.rules);
          yield* stream(Object.freeze({ ...healed, signal: options.signal ? AbortSignal.any([options.signal, controller.signal]) : controller.signal }));
        } finally { auxiliaryCalls?.delete(controller); }
        return;
      }
      throw new Error("Current vault rules missing from model request; this preset is paused");
    }
    yield* next();
  } finally { await operation({ action: "release", lease }); }
}

/** Inject current rules into the effective system prompt without breaking the loop request shape. */
function healRequest(options, rules) {
  if (Array.isArray(options.messages) && options.messages.length > 0) {
    const first = options.messages[0];
    if (first?.role === "system") {
      const text = typeof first.content === "string" ? first.content : first.content?.map((c) => c?.text ?? "").join("") ?? "";
      // dsh-llm 契约要求 content 为块数组(contentHasImage 等对每条消息直接 .some);
      // 字符串 content 会在 pi-ai 适配层抛 "content.some is not a function"。
      return { ...options, messages: [{ ...first, content: [{ type: "text", text: `${text}\n\n${rules}` }] }, ...options.messages.slice(1)] };
    }
    return { ...options, messages: [{ role: "system", content: [{ type: "text", text: rules }] }, ...options.messages] };
  }
  return { ...options, system: `${options.system ?? ""}\n\n${rules}` };
}

/** 只读工具:不需要审批;其余一律 ask(写入/破坏性逐次确认)。 */
export const READ_ONLY_TOOLS = new Set(["query_stats"]);

/**
 * 审批分类(供 tools/pre-execute 瀑布):
 * 返回 "allow" | "ask" | null(非本插件工具,交回瀑布)。
 * writeVerdict 控制写工具走向,默认 "ask";传 "allow" 即跳过逐次审批。
 */
export function classifyApproval(execName, writeVerdict = "ask") {
  if (typeof execName !== "string" || !execName.startsWith(TOOL_PREFIX)) return null;
  return READ_ONLY_TOOLS.has(execName.slice(TOOL_PREFIX.length)) ? "allow" : writeVerdict;
}

/** JSON Schema object → ParameterSchemaSpec(dsh defineTool 的 parameters)。 */
export function toParameterSpec(schema) {
  const spec = {};
  if (schema === null || typeof schema !== "object") return spec;
  const required = new Set(Array.isArray(schema.required) ? schema.required : []);
  for (const [key, value] of Object.entries(schema.properties ?? {})) {
    if (value === null || typeof value !== "object") continue;
    const entry = { type: value.type ?? "string" };
    if (required.has(key)) entry.required = true;
    if (typeof value.description === "string") entry.description = value.description;
    if (Array.isArray(value.enum)) entry.enum = value.enum;
    if (value.items !== null && typeof value.items === "object") {
      entry.items = value.items;
    }
    spec[key] = entry;
  }
  return spec;
}

/**
 * 回调执行器:把工具调用 POST 给 Next 应用写者。
 * 约定:请求 { name, args };成功应答 { ok:true, result },
 * 领域错误 { ok:false, error }(HTTP 200);其余非 2xx 视为传输失败。
 */
export function createCallbackExecutor({ callbackUrl, secret, fetchImpl = fetch, timeoutMs = 15_000 }) {
  return async function execute(name, args, sessionId) {
    const res = await fetchImpl(callbackUrl, {
      method: "POST",
      headers: { "content-type": "application/json", "x-dsh-internal": secret },
      body: JSON.stringify({ name, args, sessionId }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) throw new Error(`workasis 写者错误 HTTP ${res.status}`);
    const body = await res.json();
    if (body?.ok !== true) throw new Error(body?.error ?? "workasis 写者拒绝");
    return body.result;
  };
}

/** 拉取工具清单(容器启动时 Next 可能未就绪,有限重试)。 */
export async function fetchToolListing({ callbackUrl, secret, fetchImpl = fetch, attempts = 10, delayMs = 3_000, log = console }) {
  for (let i = 1; i <= attempts; i++) {
    try {
      const res = await fetchImpl(callbackUrl, {
        headers: { "x-dsh-internal": secret },
        signal: AbortSignal.timeout(5_000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = await res.json();
      if (!Array.isArray(body?.tools)) throw new Error("清单缺少 tools 数组");
      return body.tools;
    } catch (error) {
      log.warn?.(`[workasis-tools] 拉取工具清单失败(${i}/${attempts}): ${error.message}`);
      if (i < attempts) await new Promise((r) => setTimeout(r, delayMs));
    }
  }
  return [];
}
