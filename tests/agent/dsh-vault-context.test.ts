import { expect, it, vi } from "vitest";
import { createVaultAdmission, assembleVaultRules } from "../../server/dsh-vault-context.mjs";
import { guardVaultModelCall } from "../../server/dsh-plugin/core.mjs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

it("holds a lease until native execution is idle and binds only newly created sessions", async () => {
  const operations: Record<string, unknown>[] = [];
  const fetchImpl = vi.fn(async (_url, options) => {
    const body = JSON.parse(options.body);
    operations.push(body);
    return Response.json(body.action === "acquire" ? { lease: "lease" } : { ok: true });
  });
  let running = true;
  const admission = createVaultAdmission({ contextUrl: "http://app/context", secret: "test", fetchImpl,
    rpcCall: async () => ({ items: [{ sessionId: "new", running }] }), pollMs: 1 });
  const create = await admission.admit("session/create", { payload: { args: { request: {} } } });
  await create.complete({ result: { ok: true, value: { sessionId: "new" } } });
  expect(operations.map((o) => o.action)).toEqual(["acquire", "bind", "release"]);
  operations.length = 0;
  const turn = await admission.admit("session/prompt", { payload: { args: { request: { sessionId: "new" } } } });
  const done = turn.complete({ result: { ok: true, value: { accepted: true } } });
  await new Promise((resolve) => setTimeout(resolve, 5));
  expect(operations).toEqual([{ action: "acquire", sessionId: "new" }]);
  running = false;
  await done;
  expect(operations.at(-1)?.action).toBe("release");
});

it("carries the declared domain onto a created session and inherits it on a fork", async () => {
  const operations: Record<string, unknown>[] = [];
  const admission = createVaultAdmission({ contextUrl: "http://app/context", secret: "test", pollMs: 1,
    fetchImpl: async (_url, options) => {
      const body = JSON.parse(String(options?.body));
      operations.push(body);
      return Response.json(body.action === "acquire" ? { lease: "lease" } : { ok: true });
    },
    rpcCall: async () => ({ items: [] }),
  });
  const work = await admission.admit("session/create", { payload: { args: { request: {} } } }, "work");
  await work.complete({ result: { ok: true, value: { sessionId: "new" } } });
  expect(operations).toContainEqual({ action: "bind", lease: "lease", sessionId: "new", domain: "work" });
  operations.length = 0;
  // 分叉跟随源会话,而不是跟随浏览器当下的模式:分支一次工作对话仍然是工作。
  const fork = await admission.admit("session/fork", { payload: { args: { request: { sessionId: "new" } } } }, "life");
  await fork.complete({ result: { ok: true, value: { sessionId: "branch" } } });
  expect(operations).toContainEqual({ action: "bind", lease: "lease", sessionId: "branch", inheritFrom: "new" });
  operations.length = 0;
  // 没表态就不带字段:由应用落缺省归属,代理不替它猜。
  const undeclared = await admission.admit("session/create", { payload: { args: { request: {} } } });
  await undeclared.complete({ result: { ok: true, value: { sessionId: "plain" } } });
  expect(operations).toContainEqual({ action: "bind", lease: "lease", sessionId: "plain" });
});

it("rejects adopting arbitrary session IDs and disallows missing prompt identity", async () => {
  const admission = createVaultAdmission({ contextUrl: "http://app/context", secret: "test", rpcCall: async () => ({ items: [] }) });
  await expect(admission.admit("session/create", { payload: { args: { request: { sessionId: "old" } } } })).rejects.toThrow("adopt");
  await expect(admission.admit("session/prompt", { payload: { args: { request: {} } } })).rejects.toThrow("sessionId");
});

it("creates new sessions in the isolated workspace even if native UI remembers an old vault", async () => {
  const body = { payload: { args: { request: { workspaceId: "old-vault", cwd: "/old-vault" } } } };
  const workspace = await mkdtemp(path.join(tmpdir(), "dsh-isolated-"));
  try {
    const admission = createVaultAdmission({ contextUrl: "http://app/context", secret: "test", workspace,
      rpcCall: async () => ({}), fetchImpl: async () => Response.json({ lease: "lease", generation: "generation" }) });
    await admission.admit("session/create", body);
    expect(body.payload.args.request).toEqual({ cwd: path.join(workspace, "generation") });
  } finally { await rm(workspace, { recursive: true, force: true }); }
});

it.each(["missing-root", "relative-root", "rpc-error", "missing-id"])("releases local creation admission on %s without forwarding a stale workspace", async (failure) => {
  const operations: string[] = [];
  const admission = createVaultAdmission({ contextUrl: "http://app/context", secret: "test", localVaultWorkspace: true,
    fetchImpl: async (_url, init) => {
      const action = JSON.parse(String(init?.body)).action;
      operations.push(action);
      return Response.json({ lease: "lease", generation: "generation", root: failure === "missing-root" ? undefined : failure === "relative-root" ? "relative" : "/current-vault" });
    },
    rpcCall: async () => { if (failure === "rpc-error") throw new Error("unavailable"); return {}; },
  });
  await expect(admission.admit("session/create", { payload: { args: { request: { workspaceId: "old" } } } })).rejects.toThrow();
  expect(operations).toEqual(["acquire", "release"]);
});

it("turns a workspace blank reuse hint into a fresh creation and binds only the returned ID", async () => {
  const operations: unknown[] = [];
  const admission = createVaultAdmission({
    contextUrl: "http://app/context", secret: "test", localVaultWorkspace: true,
    fetchImpl: async (_, options) => {
      if (typeof options?.body !== "string") throw new Error("Expected JSON request");
      operations.push(JSON.parse(options.body));
      return Response.json({ lease: "lease", generation: "generation", root: "/current" });
    },
    rpcCall: async () => ({ workspace: { workspaceId: "canonical" }, items: [] }),
  });
  const request = { workspaceId: "previous", sessionId: "blank", agentPreset: "default" };
  const handle = await admission.admit("session/create", { payload: { args: { request } } }, "work");
  expect(request).toEqual({ workspaceId: "canonical", agentPreset: "default" });
  await handle.complete({ result: { ok: true, value: { sessionId: "fresh" } } });
  expect(operations).toEqual([
    { action: "acquire" }, { action: "bind", lease: "lease", sessionId: "fresh", domain: "work" },
    { action: "release", lease: "lease" },
  ]);
});

it("uses the native canonical workspace identity and removes a client cwd", async () => {
  const body = { payload: { args: { request: { cwd: "/stale", agentPreset: "default" } } } };
  const admission = createVaultAdmission({ contextUrl: "http://app/context", secret: "test", localVaultWorkspace: true,
    fetchImpl: async () => Response.json({ lease: "lease", generation: "generation", root: "/current-vault" }),
    rpcCall: async () => ({ workspace: { workspaceId: "canonical" }, created: false }),
  });
  await admission.admit("session/create", body);
  expect(body.payload.args.request).toEqual({ workspaceId: "canonical", agentPreset: "default" });
});

it("loads authenticated rules for the actual session into the system assembly, fail closed", async () => {
  const assembly = { sections: [], variables: {} };
  const fetchImpl = vi.fn(async (_url: Parameters<typeof fetch>[0]) => Response.json({ rules: "current vault rules {{literal}}" }));
  await assembleVaultRules(assembly, { agent: { session: { id: "current" } } }, { contextUrl: "http://app/context", secret: "test", fetchImpl });
  expect(fetchImpl.mock.calls[0][0]).toContain("sessionId=current");
  expect(assembly.sections).toEqual([{ name: "workasis:vault", text: "{{workasis_vault_rules}}" }]);
  expect(assembly.variables).toEqual({ workasis_vault_rules: "current vault rules {{literal}}" });
  await expect(assembleVaultRules(assembly, { agent: { session: { id: "old" } } }, {
    contextUrl: "http://app/context", secret: "test", fetchImpl: async () => Response.json({ error: "historical" }, { status: 409 }),
  })).rejects.toThrow("historical");
});

it("guards the actual model call against stripped rules and holds admission through streaming", async () => {
  const operations: string[] = [];
  const fetchImpl: typeof fetch = async (_url, options) => {
    if (options?.method !== "POST") return Response.json({ rules: "current rules" });
    const action = JSON.parse(String(options.body)).action;
    operations.push(action);
    return Response.json(action === "acquire" ? { lease: "model-lease" } : { ok: true });
  };
  let called = false;
  async function* next() { called = true; yield "chunk"; }
  const config = { contextUrl: "http://app/context", secret: "test", fetchImpl };
  const stripped = guardVaultModelCall({ sessionId: "new", system: "custom complete prompt" }, next, config);
  await expect(stripped.next()).rejects.toThrow("rules");
  expect(called).toBe(false);
  const stream = guardVaultModelCall({ sessionId: "new", system: "prefix\ncurrent rules" }, next, config);
  expect(await stream.next()).toEqual({ value: "chunk", done: false });
  expect(operations).toEqual(["acquire", "release", "acquire"]);
  await stream.return(undefined);
  expect(operations.at(-1)).toBe("release");
});

it.each(["session-title", "compaction"])("loads current rules for immutable %s calls without changing their original request", async (purpose) => {
  const options = Object.freeze({ sessionId: "new", purpose, system: "auxiliary instructions", messages: Object.freeze([]) });
  let received: typeof options | undefined;
  const fetchImpl: typeof fetch = async (_url, init) => Response.json(init?.method === "POST" ? { lease: "lease" } : { rules: "current rules" });
  async function* next() { throw new Error("unprotected request forwarded"); }
  async function* stream(request: typeof options): AsyncGenerator<string, void, unknown> {
    received = request;
    yield* guardVaultModelCall(request, async function* () { yield "result"; }, { contextUrl: "http://app/context", secret: "test", fetchImpl, stream });
  }
  const call = guardVaultModelCall(options, next, { contextUrl: "http://app/context", secret: "test", fetchImpl, stream });
  expect(await call.next()).toEqual({ value: "result", done: false });
  await call.next();
  expect(received?.system).toContain("current rules");
  expect(received?.system).toContain("auxiliary instructions");
  expect(options.system).toBe("auxiliary instructions");
});

it("heals loop requests by injecting rules into the effective system prompt in messages[0]", async () => {
  const fetchImpl: typeof fetch = async (_url, options) => {
    if (options?.method !== "POST") return Response.json({ rules: "current rules" });
    return Response.json({ lease: "model-lease" });
  };
  let received: any;
  async function* stream(request: any): AsyncGenerator<string, void, unknown> {
    received = request;
    yield "result";
  }
  const options = {
    sessionId: "encouragement",
    messages: [
      // 与 dsh 真实形态一致:content 为块数组;旧会话的 system head 可能缺当前规则。
      { role: "system", content: [{ type: "text", text: "You are a coding assistant." }] },
      { role: "user", content: [{ type: "text", text: "Write encouragement" }] },
    ],
  };
  const call = guardVaultModelCall(options, async function* () { yield "unprotected"; }, {
    contextUrl: "http://app/context",
    secret: "test",
    fetchImpl,
    stream,
  });
  expect(await call.next()).toEqual({ value: "result", done: false });
  expect(received.messages[0].role).toBe("system");
  // dsh-llm 契约:每条消息的 content 必须是块数组(适配层对其直接 .some/.filter)。
  expect(received.messages.every((m: any) => Array.isArray(m.content))).toBe(true);
  expect(received.messages[0].content[0].type).toBe("text");
  expect(received.messages[0].content[0].text).toContain("You are a coding assistant.");
  expect(received.messages[0].content[0].text).toContain("current rules");
  expect(received.messages[1].role).toBe("user");
});

it("heals string-content system heads into block arrays without crashing downstream .some checks", async () => {
  const fetchImpl: typeof fetch = async (_url, options) => {
    if (options?.method !== "POST") return Response.json({ rules: "current rules" });
    return Response.json({ lease: "model-lease" });
  };
  let received: any;
  async function* stream(request: any): AsyncGenerator<string, void, unknown> {
    received = request;
    yield "result";
  }
  const options = {
    sessionId: "encouragement",
    messages: [{ role: "system", content: "You are a coding assistant." }],
  };
  const call = guardVaultModelCall(options, async function* () { yield "unprotected"; }, {
    contextUrl: "http://app/context",
    secret: "test",
    fetchImpl,
    stream,
  });
  expect(await call.next()).toEqual({ value: "result", done: false });
  // 回归:healed 消息若带字符串 content,dsh-llm contentHasImage 会抛
  // "content.some is not a function"(2026-11-23 生产复盘生成失败)。
  expect(Array.isArray(received.messages[0].content)).toBe(true);
  expect(received.messages[0].content[0].type).toBe("text");
  expect(received.messages[0].content[0].text).toContain("You are a coding assistant.");
  expect(received.messages[0].content[0].text).toContain("current rules");
});

it("heals requests with no system message by prepending one", async () => {
  const fetchImpl: typeof fetch = async (_url, options) => {
    if (options?.method !== "POST") return Response.json({ rules: "current rules" });
    return Response.json({ lease: "model-lease" });
  };
  let received: any;
  async function* stream(request: any): AsyncGenerator<string, void, unknown> {
    received = request;
    yield "result";
  }
  const options = {
    sessionId: "encouragement",
    messages: [{ role: "user", content: [{ type: "text", text: "Write encouragement" }] }],
  };
  const call = guardVaultModelCall(options, async function* () { yield "unprotected"; }, {
    contextUrl: "http://app/context",
    secret: "test",
    fetchImpl,
    stream,
  });
  expect(await call.next()).toEqual({ value: "result", done: false });
  expect(received.messages[0].role).toBe("system");
  expect(received.messages[0].content).toEqual([{ type: "text", text: "current rules" }]);
  expect(received.messages[1].role).toBe("user");
  expect(received.messages.every((m: any) => Array.isArray(m.content))).toBe(true);
});

it("healed requests satisfy the real dsh-llm contentHasImage contract", async () => {
  // dsh-llm 对每条消息直接 content.some(...);字符串 content 即生产报的
  // "content.some is not a function"。用真实实现锁住这个契约。
  const { contentHasImage } = await import("@deepseek-ai/dsh-llm");
  expect(() => contentHasImage("text" as never)).toThrow("content.some is not a function");

  const fetchImpl: typeof fetch = async (_url, options) => {
    if (options?.method !== "POST") return Response.json({ rules: "current rules" });
    return Response.json({ lease: "model-lease" });
  };
  let received: any;
  async function* stream(request: any): AsyncGenerator<string, void, unknown> {
    received = request;
    yield "result";
  }
  const options = {
    sessionId: "review-gen:2026-11-W4",
    messages: [
      { role: "system", content: [{ type: "text", text: "stale prompt without rules" }] },
      { role: "user", content: [{ type: "text", text: "写本周复盘" }] },
    ],
  };
  const call = guardVaultModelCall(options, async function* () { yield "unprotected"; }, {
    contextUrl: "http://app/context",
    secret: "test",
    fetchImpl,
    stream,
  });
  expect(await call.next()).toEqual({ value: "result", done: false });
  for (const message of received.messages) {
    expect(() => contentHasImage(message.content)).not.toThrow();
  }
});
