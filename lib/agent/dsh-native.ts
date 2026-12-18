/**
 * dsh 原生 RPC 客户端:Next.js 服务端经认证代理调用单 dsh web 运行时。
 * 模型权威 = 用户原生选择:缺省不在参数里带 provider/model,
 * 由运行时的 modelCatalog.default(= 原生设置)决定。
 *
 * 读路径用 session/list 的 projections(turnOutline/tokenUsage/sessionStats),
 * 不用 session/page(spike 证实它只返回部分事件窗口)。
 * 空转防护:turn 完成但 outputTokens=0/回复为空视为失败(未配置 provider
 * 的"静默空转"不能当成成功)。
 */

import WebSocket from "ws";

export class DshNativeError extends Error {}
/** turn 完成但没有任何输出(静默空转)。 */
export class DshEmptyTurnError extends DshNativeError {}
/** 等待 turn 超时。 */
export class DshTurnTimeoutError extends DshNativeError {}

/** session/follow 实时流配置(remote.mux WebSocket,经认证代理)。 */
export interface NativeMuxOptions {
  /** ws(s)://host:port/api/remote.mux */
  url: string;
  /** x-dsh-internal 服务凭据 */
  internalSecret: string;
}

type FollowFrame =
  | { kind: "item"; value: unknown }
  | { kind: "fail"; error: Error }
  | { kind: "end" };

function isSnapshot(value: unknown): boolean {
  return typeof value === "object" && value !== null && (value as { type?: string }).type === "snapshot";
}

function followEvent(value: unknown): { type: string; data: unknown } | null {
  if (typeof value !== "object" || value === null) return null;
  const v = value as { type?: string; event?: { type?: string; data?: unknown } };
  if (v.type !== "event" || typeof v.event?.type !== "string") return null;
  return { type: v.event.type, data: v.event.data };
}

/** 参数 wire 名特例(spike 实测;缺省为 "request",无参方法给空 args)。 */
const ARG_FIELD: Record<string, string | null> = {
  "session/modelCatalog": null,
  "session/list": "_request",
};

export interface NativeRpcOptions {
  /** 认证代理地址,如 http://dsh:3082(容器内)或 http://127.0.0.1:3082(开发) */
  baseUrl: string;
  /** x-dsh-internal 服务凭据 */
  internalSecret: string;
  fetchImpl?: typeof fetch;
  /** 单请求超时(默认 15s) */
  requestTimeoutMs?: number;
}

export function createNativeRpc(options: NativeRpcOptions) {
  const baseUrl = options.baseUrl.replace(/\/$/, "");
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeout = options.requestTimeoutMs ?? 15_000;

  return async function call<T>(method: string, request?: unknown): Promise<T> {
    const field = ARG_FIELD[method];
    const args = field === null || field === undefined && request === undefined
      ? {}
      : { [field ?? "request"]: request };
    const res = await fetchImpl(`${baseUrl}/api/${method}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-dsh-internal": options.internalSecret,
      },
      body: JSON.stringify({
        type: "client-request",
        rpcId: crypto.randomUUID(),
        method,
        payload: { args },
      }),
      signal: AbortSignal.timeout(timeout),
    });
    if (!res.ok) throw new DshNativeError(`${method}: HTTP ${res.status}`);
    const body = (await res.json()) as {
      result?: { ok: boolean; value?: unknown; error?: { message?: string } };
    };
    if (body.result?.ok !== true) {
      throw new DshNativeError(
        `${method}: ${body.result?.error?.message ?? "RPC 失败"}`,
      );
    }
    return body.result.value as T;
  };
}

export type NativeRpc = ReturnType<typeof createNativeRpc>;

export interface DeleteSessionResult {
  ok: boolean;
  deleted: string[];
  removedDirs: string[];
  /** 派生索引(sqlite session-query)是否已对账清除 */
  indexReconciled: boolean;
}

/**
 * 永久删除原生会话(含 fork/子代理后代):走 dsh 容器的内部控制服务
 * (dsh 0.1.2-rc.1 无删除 RPC,由控制服务停写入方后移除持久化目录)。
 * controlUrl 默认 127.0.0.1:3083(开发);compose 内为 http://dsh:3083。
 */
export async function deleteNativeSession(options: {
  controlUrl: string;
  internalSecret: string;
  sessionId: string;
  fetchImpl?: typeof fetch;
}): Promise<DeleteSessionResult> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const res = await fetchImpl(`${options.controlUrl.replace(/\/$/, "")}/session/delete`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-dsh-internal": options.internalSecret,
    },
    body: JSON.stringify({ sessionId: options.sessionId }),
    signal: AbortSignal.timeout(30_000),
  });
  const body = (await res.json()) as DeleteSessionResult & { error?: string };
  if (!res.ok) throw new DshNativeError(body.error ?? `session/delete: HTTP ${res.status}`);
  return body;
}

export interface ModelCatalog {
  default: { provider: string; model: string; reasoningEffort?: string };
  routableProviders: string[];
  failures: Array<{ id: string; message: string }>;
}

export interface SessionListItem {
  sessionId: string;
  running: boolean;
  projections?: {
    values?: {
      sessionStats?: { turns?: number };
      tokenUsage?: { outputTokens?: number };
      modelSelection?: { lastUsed?: { provider: string; model: string } | null };
      turnOutline?: Array<{ turn: number; prompt: string; response: string }>;
    };
  };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class DshNativeClient {
  constructor(
    private readonly rpc: NativeRpc,
    private readonly mux?: NativeMuxOptions,
  ) {}

  modelCatalog(): Promise<ModelCatalog> {
    return this.rpc<ModelCatalog>("session/modelCatalog");
  }

  /** 健康检查:原生默认 provider 必须可路由(配置权威在原生侧)。 */
  async health(): Promise<{ ok: boolean; provider?: string; model?: string; failures: string[] }> {
    try {
      const catalog = await this.modelCatalog();
      const ok = catalog.routableProviders.includes(catalog.default.provider);
      return {
        ok,
        provider: catalog.default.provider,
        model: catalog.default.model,
        failures: catalog.failures.map((f) => `${f.id}: ${f.message}`),
      };
    } catch (error) {
      return { ok: false, failures: [error instanceof Error ? error.message : String(error)] };
    }
  }

  async createSession(cwd?: string): Promise<string> {
    const created = await this.rpc<{ sessionId: string }>(
      "session/create",
      cwd === undefined ? {} : { cwd },
    );
    return created.sessionId;
  }

  private async sessionState(sessionId: string) {
    const list = await this.rpc<{ items: SessionListItem[] }>("session/list", {});
    return list.items.find((s) => s.sessionId === sessionId);
  }

  private turnsOf(item: SessionListItem | undefined): number {
    return item?.projections?.values?.sessionStats?.turns ?? 0;
  }

  /**
   * 发一条 prompt 并等本轮 turn 完成,返回最终回复。
   * 模型不指定:由运行时原生默认(用户原生选择)决定。
   */
  async runTurn(
    sessionId: string,
    text: string,
    opts?: { timeoutMs?: number; pollMs?: number },
  ): Promise<{ response: string; outputTokens: number; provider?: string; model?: string }> {
    const timeoutMs = opts?.timeoutMs ?? 120_000;
    const pollMs = opts?.pollMs ?? 1_500;
    const baseline = this.turnsOf(await this.sessionState(sessionId));

    await this.rpc("session/prompt", {
      requestId: crypto.randomUUID(),
      sessionId,
      mode: "queue",
      content: [{ type: "text", text }],
      clientTimeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    });

    const deadline = Date.now() + timeoutMs;
    for (;;) {
      await sleep(pollMs);
      const item = await this.sessionState(sessionId);
      const turns = this.turnsOf(item);
      if (turns > baseline && item !== undefined && item.running === false) {
        const values = item.projections?.values;
        const outline = values?.turnOutline ?? [];
        const last = outline[outline.length - 1];
        const outputTokens = values?.tokenUsage?.outputTokens ?? 0;
        const response = last?.response ?? "";
        if (response.trim() === "" || outputTokens === 0) {
          throw new DshEmptyTurnError(
            "turn 完成但无输出(模型未配置或 provider 静默失败)",
          );
        }
        return {
          response,
          outputTokens,
          provider: values?.modelSelection?.lastUsed?.provider,
          model: values?.modelSelection?.lastUsed?.model,
        };
      }
      if (Date.now() > deadline) {
        throw new DshTurnTimeoutError(`等待 turn 完成超时(${timeoutMs}ms)`);
      }
    }
  }

  /**
   * 发一条 prompt 并经 session/follow 逐 text-delta 流式产出本 turn 回复。
   * follow 先于 prompt 打开(等 snapshot 落地),保证本 turn 事件一条不漏。
   */
  async *runTurnStreaming(
    sessionId: string,
    text: string,
    opts?: { timeoutMs?: number; signal?: AbortSignal },
  ): AsyncGenerator<string, void> {
    if (this.mux === undefined) throw new DshNativeError("未配置 mux 流式通道");
    opts?.signal?.throwIfAborted();
    const timeoutMs = opts?.timeoutMs ?? 120_000;
    const streamId = crypto.randomUUID();
    const socket = new WebSocket(this.mux.url, {
      headers: { "x-dsh-internal": this.mux.internalSecret },
      handshakeTimeout: Math.min(15_000, timeoutMs),
    });

    const queue: FollowFrame[] = [];
    let notify: (() => void) | null = null;
    const push = (frame: FollowFrame) => {
      queue.push(frame);
      notify?.();
    };
    const nextFrame = () =>
      new Promise<FollowFrame>((resolve) => {
        const buffered = queue.shift();
        if (buffered !== undefined) {
          resolve(buffered);
          return;
        }
        notify = () => {
          notify = null;
          resolve(queue.shift() ?? { kind: "end" });
        };
      });

    socket.on("message", (raw) => {
      let frame: { type?: string; streamId?: string; value?: unknown; error?: { message?: string } };
      try {
        frame = JSON.parse(String(raw));
      } catch {
        return;
      }
      if (frame.streamId !== streamId) return;
      if (frame.type === "item") push({ kind: "item", value: frame.value });
      else if (frame.type === "error")
        push({ kind: "fail", error: new DshNativeError(frame.error?.message ?? "follow 流错误") });
      else if (frame.type === "end") push({ kind: "end" });
    });
    socket.on("error", () => push({ kind: "fail", error: new DshNativeError("follow WebSocket 失败") }));
    socket.on("close", () => push({ kind: "end" }));

    const opened = new Promise<void>((resolve, reject) => {
      socket.once("open", () => resolve());
      socket.once("error", () => reject(new DshNativeError("follow WebSocket 无法连接")));
    });
    // Time out a stalled turn, rather than cutting off a model that is still emitting output.
    const timer = setTimeout(
      () => push({ kind: "fail", error: new DshTurnTimeoutError(`模型长时间没有新输出(${timeoutMs}ms)`) }),
      timeoutMs,
    );
    const onAbort = () => {
      push({ kind: "fail", error: new DshNativeError("已取消") });
      if (socket.readyState === WebSocket.CONNECTING) socket.terminate();
    };
    opts?.signal?.addEventListener("abort", onAbort, { once: true });

    let terminal = false;
    try {
      await opened;
      opts?.signal?.throwIfAborted();
      socket.send(JSON.stringify({
        type: "open",
        streamId,
        endpoint: "session/follow",
        payload: { args: { request: { address: { kind: "session", sessionId } } } },
      }));
      for (;;) {
        const frame = await nextFrame();
        if (frame.kind === "fail") throw frame.error;
        if (frame.kind === "end") throw new DshNativeError("follow 流在 snapshot 前结束");
        if (isSnapshot(frame.value)) break;
      }
      await this.rpc("session/prompt", {
        requestId: crypto.randomUUID(),
        sessionId,
        mode: "queue",
        content: [{ type: "text", text }],
        clientTimeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      });
      let textOut = false;
      for (;;) {
        opts?.signal?.throwIfAborted();
        const frame = await nextFrame();
        if (frame.kind === "fail") throw frame.error;
        if (frame.kind === "end") {
          throw new DshNativeError("模型连接在本轮完成前中断");
        }
        const event = followEvent(frame.value);
        if (event === null) continue;
        if (event.type === "assistant/chunk") {
          timer.refresh();
          const chunk = (event.data as { chunk?: { type?: string; text?: string } }).chunk;
          if (chunk?.type === "text-delta" && typeof chunk.text === "string" && chunk.text !== "") {
            textOut = true;
            yield chunk.text;
          }
          continue;
        }
        if (event.type === "assistant/message") {
          timer.refresh();
          const message = (event.data as { message?: { content?: Array<{ type?: string; text?: string }> } }).message;
          for (const block of message?.content ?? []) {
            if (block?.type === "text" && typeof block.text === "string" && block.text !== "") {
              textOut = true;
              yield block.text;
            }
          }
          continue;
        }
        if (event.type === "turn/end") {
          terminal = true;
          const reason = (event.data as { reason?: { kind?: string; error?: { message?: string } } }).reason;
          if (reason?.kind === "error") throw new DshNativeError(reason.error?.message ?? "turn 失败");
          if (reason?.kind === "aborted" || reason?.kind === "blocked") {
            throw new DshNativeError(`turn ${reason.kind}`);
          }
          break;
        }
      }
      if (!textOut) {
        throw new DshEmptyTurnError("turn 完成但无输出(模型未配置或 provider 静默失败)");
      }
    } finally {
      clearTimeout(timer);
      opts?.signal?.removeEventListener("abort", onAbort);
      if (!terminal && socket.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify({ type: "cancel", streamId }));
      }
      socket.close();
    }
  }
}
