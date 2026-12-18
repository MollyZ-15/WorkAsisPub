import { describe, expect, it } from "vitest";
import http from "node:http";
import { WebSocketServer } from "ws";
import {
  createNativeRpc,
  DshNativeClient,
  DshEmptyTurnError,
  DshNativeError,
  DshTurnTimeoutError,
} from "../../lib/agent/dsh-native";

interface FakeState {
  turns: number;
  running: boolean;
  response: string;
  outputTokens: number;
  /** true 时 prompt 后永不完成(超时测试) */
  neverComplete?: boolean;
}

/** 假 dsh RPC 服务:校验信封与 wire 名,模拟 turn 完成过程。 */
function fakeDsh(state: FakeState, captured: { bodies: unknown[] }) {
  const server = http.createServer(async (req, res) => {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw);
    captured.bodies.push({ url: req.url, body, internal: req.headers["x-dsh-internal"] });
    const method = body.method as string;
    const reply = (value: unknown) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ type: "server-response", rpcId: body.rpcId, result: { ok: true, value } }));
    };
    const fail = (message: string) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({
        type: "server-response",
        rpcId: body.rpcId,
        result: { ok: false, error: { code: "gateway/internal", message, details: {} } },
      }));
    };
    if (method === "session/modelCatalog") {
      reply({
        default: { provider: "kimi-coding", model: "k3" },
        routableProviders: ["kimi-coding", "deepseek-official"],
        failures: [],
      });
      return;
    }
    if (method === "session/create") {
      reply({ sessionId: "s-1" });
      return;
    }
    if (method === "session/prompt") {
      state.running = true;
      if (state.neverComplete !== true) {
        // 模拟异步完成:下个 tick 后 turn 落投影
        setTimeout(() => {
          state.turns += 1;
          state.running = false;
        }, 30);
      }
      reply({ accepted: true });
      return;
    }
    if (method === "session/list") {
      reply({
        items: [{
          sessionId: "s-1",
          running: state.running,
          projections: {
            values: {
              sessionStats: { turns: state.turns },
              tokenUsage: { outputTokens: state.outputTokens },
              modelSelection: { lastUsed: { provider: "kimi-coding", model: "k3" } },
              turnOutline: state.turns > 0
                ? [{ turn: 1, prompt: "你好", response: state.response }]
                : [],
            },
          },
        }],
      });
      return;
    }
    fail(`unknown method ${method}`);
  });
  return new Promise<http.Server>((resolve) => server.listen(0, "127.0.0.1", () => resolve(server)));
}

async function setup(state: FakeState) {
  const captured = { bodies: [] as unknown[] };
  const server = await fakeDsh(state, captured);
  const port = (server.address() as { port: number }).port;
  const rpc = createNativeRpc({ baseUrl: `http://127.0.0.1:${port}`, internalSecret: "sec" });
  return { server, client: new DshNativeClient(rpc), captured, port };
}

describe("dsh 原生 RPC 客户端", () => {
  it("runTurn:prompt 后轮询投影拿到最终回复与模型", async () => {
    const { server, client, captured } = await setup({ turns: 0, running: false, response: "我是 Kimi", outputTokens: 42 });
    const sessionId = await client.createSession();
    const result = await client.runTurn(sessionId, "你好", { pollMs: 20, timeoutMs: 3000 });
    expect(result.response).toBe("我是 Kimi");
    expect(result.outputTokens).toBe(42);
    expect(result.provider).toBe("kimi-coding");
    await new Promise((r) => server.close(r));
    void captured;
  });

  it("wire 名:modelCatalog 无参、list 用 _request、create 用 request;带内部凭据头", async () => {
    const { server, client, captured } = await setup({ turns: 0, running: false, response: "x", outputTokens: 1 });
    await client.modelCatalog();
    await client.createSession();
    await client.runTurn("s-1", "你好", { pollMs: 20, timeoutMs: 3000 }); // 内含 session/list
    const bodies = captured.bodies as Array<{ url: string; internal: string; body: { method: string; payload: { args: Record<string, unknown> } } }>;
    const catalog = bodies.find((b) => b.body.method === "session/modelCatalog");
    expect(catalog?.body.payload.args).toEqual({});
    const create = bodies.find((b) => b.body.method === "session/create");
    expect(create?.body.payload.args).toEqual({ request: {} });
    const list = bodies.find((b) => b.body.method === "session/list");
    expect(list?.body.payload.args).toEqual({ _request: {} });
    expect(bodies.every((b) => b.internal === "sec")).toBe(true);
    await new Promise((r) => server.close(r));
  });

  it("健康检查:默认 provider 可路由 → ok 且回报原生默认", async () => {
    const { server, client } = await setup({ turns: 0, running: false, response: "x", outputTokens: 1 });
    const h = await client.health();
    expect(h).toMatchObject({ ok: true, provider: "kimi-coding", model: "k3" });
    await new Promise((r) => server.close(r));
  });

  it("静默空转(outputTokens=0/空回复)抛 DshEmptyTurnError", async () => {
    const { server, client } = await setup({ turns: 0, running: false, response: "", outputTokens: 0 });
    await expect(client.runTurn("s-1", "你好", { pollMs: 20, timeoutMs: 3000 })).rejects.toBeInstanceOf(DshEmptyTurnError);
    await new Promise((r) => server.close(r));
  });

  it("超时抛 DshTurnTimeoutError", async () => {
    const { server, client } = await setup({ turns: 0, running: true, response: "", outputTokens: 0, neverComplete: true });
    await expect(client.runTurn("s-1", "你好", { pollMs: 20, timeoutMs: 150 })).rejects.toBeInstanceOf(DshTurnTimeoutError);
    await new Promise((r) => server.close(r));
  });

  it("RPC 失败抛 DshNativeError", async () => {
    const { server, client } = await setup({ turns: 0, running: false, response: "x", outputTokens: 1 });
    const rpc = createNativeRpc({ baseUrl: `http://127.0.0.1:${(server.address() as { port: number }).port}`, internalSecret: "sec" });
    await expect(rpc("session/bogus", {})).rejects.toBeInstanceOf(DshNativeError);
    void client;
    await new Promise((r) => server.close(r));
  });
});

/** 假 mux WS 服务:记录 open/cancel 帧,按 script 回放生成的服务端帧。 */
function fakeMux(
  captured: { open?: { endpoint: string; payload: unknown }; cancelled?: boolean; internal?: unknown },
  script: (send: (frame: Record<string, unknown>) => void) => void,
) {
  const wss = new WebSocketServer({ port: 0, host: "127.0.0.1" });
  wss.on("connection", (socket, req) => {
    captured.internal = req.headers["x-dsh-internal"];
    socket.on("message", (raw) => {
      const msg = JSON.parse(String(raw)) as { type: string; streamId: string; endpoint?: string; payload?: unknown };
      if (msg.type === "open") {
        captured.open = { endpoint: msg.endpoint ?? "", payload: msg.payload };
        script((frame) => socket.send(JSON.stringify({ streamId: msg.streamId, ...frame })));
      }
      if (msg.type === "cancel") captured.cancelled = true;
    });
  });
  return new Promise<WebSocketServer>((resolve) => wss.on("listening", () => resolve(wss)));
}

function muxPort(wss: WebSocketServer): number {
  const address = wss.address();
  if (typeof address === "object" && address !== null) return address.port;
  throw new Error("wss not listening");
}

const SNAPSHOT = { type: "snapshot", header: {}, cursor: 0, records: [], hasMore: false, projections: {} };
const textDelta = (text: string) => ({
  type: "event",
  event: { type: "assistant/chunk", seq: 1, time: 1, data: { turn: 1, step: 1, chunk: { type: "text-delta", index: 0, text } } },
});
const reasoningDelta = (text: string) => ({
  type: "event",
  event: { type: "assistant/chunk", seq: 1, time: 1, data: { turn: 1, step: 1, chunk: { type: "reasoning-delta", index: 0, text } } },
});
const turnEnd = (reason: unknown) => ({
  type: "event",
  event: { type: "turn/end", seq: 2, time: 2, data: { turn: 1, reason } },
});

async function setupStreaming(
  state: FakeState,
  script: (send: (frame: Record<string, unknown>) => void) => void,
  captured: { open?: { endpoint: string; payload: unknown }; cancelled?: boolean; internal?: unknown } = {},
) {
  const httpCaptured = { bodies: [] as unknown[] };
  const server = await fakeDsh(state, httpCaptured);
  const wss = await fakeMux(captured, script);
  const port = (server.address() as { port: number }).port;
  const rpc = createNativeRpc({ baseUrl: `http://127.0.0.1:${port}`, internalSecret: "sec" });
  const client = new DshNativeClient(rpc, { url: `ws://127.0.0.1:${muxPort(wss)}/api/remote.mux`, internalSecret: "sec" });
  return { server, wss, client, httpCaptured };
}

async function closeAll(server: http.Server, wss: WebSocketServer) {
  for (const client of wss.clients) client.terminate();
  await new Promise((r) => wss.close(r));
  await new Promise((r) => server.close(r));
}

describe("runTurnStreaming(session/follow)", () => {
  it("逐 text-delta yield,跳过 reasoning 等非文本 chunk;open 帧携带 follow 参数", async () => {
    const captured: { open?: { endpoint: string; payload: unknown }; internal?: unknown } = {};
    const { server, wss, client } = await setupStreaming(
      { turns: 0, running: false, response: "x", outputTokens: 1 },
      (send) => {
        send({ type: "item", value: SNAPSHOT });
        send({ type: "item", value: reasoningDelta("想一下") });
        send({ type: "item", value: textDelta("你好") });
        send({ type: "item", value: textDelta("世界") });
        send({ type: "item", value: turnEnd({ kind: "completed" }) });
      },
      captured,
    );
    let out = "";
    for await (const delta of client.runTurnStreaming("s-1", "你好")) out += delta;
    expect(out).toBe("你好世界");
    expect(captured.open?.endpoint).toBe("session/follow");
    expect(captured.open?.payload).toEqual({ args: { request: { address: { kind: "session", sessionId: "s-1" } } } });
    expect(captured.internal).toBe("sec");
    await closeAll(server, wss);
  });

  it("turn/end 带 error reason → DshNativeError", async () => {
    const { server, wss, client } = await setupStreaming(
      { turns: 0, running: false, response: "x", outputTokens: 1 },
      (send) => {
        send({ type: "item", value: SNAPSHOT });
        send({ type: "item", value: textDelta("半截") });
        send({ type: "item", value: turnEnd({ kind: "error", error: { message: "quota exhausted", code: "rate_limit" } }) });
      },
    );
    await expect(async () => {
      for await (const delta of client.runTurnStreaming("s-1", "你好")) void delta;
    }).rejects.toThrow("quota exhausted");
    await closeAll(server, wss);
  });

  it("rejects a follow stream that ends after partial text without turn/end", async () => {
    const { server, wss, client } = await setupStreaming(
      { turns: 0, running: false, response: "x", outputTokens: 1 },
      (send) => {
        send({ type: "item", value: SNAPSHOT });
        send({ type: "item", value: textDelta("半截") });
        send({ type: "end" });
      },
    );
    const stream = client.runTurnStreaming("s-1", "你好");
    try {
      await expect(stream.next()).resolves.toEqual({ value: "半截", done: false });
      await expect(stream.next()).rejects.toThrow("模型连接在本轮完成前中断");
    } finally {
      await closeAll(server, wss);
    }
  });

  it("整 turn 无文本 delta → DshEmptyTurnError", async () => {
    const { server, wss, client } = await setupStreaming(
      { turns: 0, running: false, response: "x", outputTokens: 1 },
      (send) => {
        send({ type: "item", value: SNAPSHOT });
        send({ type: "item", value: turnEnd({ kind: "completed" }) });
      },
    );
    await expect(async () => {
      for await (const delta of client.runTurnStreaming("s-1", "你好")) void delta;
    }).rejects.toBeInstanceOf(DshEmptyTurnError);
    await closeAll(server, wss);
  });

  it("超时 → DshTurnTimeoutError", async () => {
    const { server, wss, client } = await setupStreaming(
      { turns: 0, running: false, response: "x", outputTokens: 1, neverComplete: true },
      (send) => send({ type: "item", value: SNAPSHOT }),
    );
    await expect(async () => {
      for await (const delta of client.runTurnStreaming("s-1", "你好", { timeoutMs: 120 })) void delta;
    }).rejects.toBeInstanceOf(DshTurnTimeoutError);
    await closeAll(server, wss);
  });

  it("调用方 AbortSignal 取消 → 抛错并发送 cancel 帧", async () => {
    const captured: { cancelled?: boolean } = {};
    const { server, wss, client } = await setupStreaming(
      { turns: 0, running: false, response: "x", outputTokens: 1, neverComplete: true },
      (send) => send({ type: "item", value: SNAPSHOT }),
      captured,
    );
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 50);
    await expect(async () => {
      for await (const delta of client.runTurnStreaming("s-1", "你好", { signal: controller.signal })) void delta;
    }).rejects.toThrow();
    await new Promise((r) => setTimeout(r, 20));
    expect(captured.cancelled).toBe(true);
    await closeAll(server, wss);
  });

  it("mux 未配置 → DshNativeError", async () => {
    const { server, client } = await setup({ turns: 0, running: false, response: "x", outputTokens: 1 });
    await expect(async () => {
      for await (const delta of client.runTurnStreaming("s-1", "你好")) void delta;
    }).rejects.toBeInstanceOf(DshNativeError);
    await new Promise((r) => server.close(r));
  });
});
