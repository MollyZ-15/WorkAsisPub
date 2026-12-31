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
/** Opt-in application progress contains counters only, never reasoning or tool payload. */
export interface NativeTurnProgress {
  phase: "connecting" | "queued" | "running" | "output" | "tool" | "waiting" | "finished";
  event?: "snapshot" | "turn-start" | "step-start" | "attempt-start" | "text-delta" | "reasoning-delta" | "tool-delta" | "usage" | "assistant-message" | "attempt-end" | "step-end" | "turn-end" | "tool-call" | "tool-result" | "running-status";
  elapsedMs: number;
  observedTextChars: number;
  observedReasoningEvents: number;
  observedToolEvents: number;
  lastObservedAt?: number;
  running?: boolean;
}

export interface NativeWritingStreamOptions {
  /** Both modes carry ordinary model text only; the consumer parses structured text. */
  streamMode?: "text" | "structured";
  /** Backward alias for the dedicated timeline no-tool, single-response mode. */
  writingStream?: boolean;
  onProgress?: (progress: NativeTurnProgress) => void;
  /** Only set by owners of the application-created turn/session. */
  cancelOnAbort?: boolean;
}

interface NativeTurnStreamingOptions extends NativeWritingStreamOptions {
  timeoutMs?: number;
  signal?: AbortSignal;
  /** Bounded silent-attempt allowance, primarily overrideable in protocol tests. */
  writingMaxIdleMs?: number;
  writingHardLimitMs?: number;
}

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

  /** DSH 0.2.2 SessionStateRequest is targeted and passive; no session history. */
  private async writingSessionState(sessionId:string):Promise<{running:boolean;queued:number;inputRequired:boolean}> {
    const result=await this.rpc<{running?:boolean;queue?:unknown[]|null;pendingInput?:unknown[]}>("session/state",{sessionId});
    if(typeof result.running!=="boolean")throw new DshNativeError("DSH 会话状态响应不完整");
    return {running:result.running,queued:Array.isArray(result.queue)?result.queue.length:0,inputRequired:Array.isArray(result.pendingInput)&&result.pendingInput.length>0};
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
    opts?: NativeTurnStreamingOptions,
  ): AsyncGenerator<string, void> {
    if (opts?.writingStream || opts?.streamMode) {
      yield* this.runNativeV2TurnStreaming(sessionId, text, opts);
      return;
    }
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

    let terminal = false;let promptSent=false;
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
      promptSent=true;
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
        if (event.type === "tool/call" || event.type === "tool/result") timer.refresh();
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
      // The documented native cancel RPC is distinct from unsubscribing the follow stream.
      if(!terminal&&promptSent&&opts?.cancelOnAbort){try{await this.rpc("session/cancel",{sessionId});}catch{/* original failure remains authoritative */}}
      socket.close();
    }
  }

  /**
   * v2 journal omits durable assistant/chunk. The pinned DSH session controller
   * exposes live process-local frames only via SessionFollowRequest.assistantStream.
   * Opt-in application callers receive ordinary text and safe progress. The
   * dedicated writing alias additionally forbids tools/second responses.
   */
  private async *runNativeV2TurnStreaming(
    sessionId: string,
    text: string,
    opts: NativeTurnStreamingOptions,
  ): AsyncGenerator<string, void> {
    if (!this.mux) throw new DshNativeError("未配置 mux 流式通道");
    opts.signal?.throwIfAborted();
    const idleMs = opts.timeoutMs ?? 120_000;
    const directWriting=opts.writingStream===true;
    const hardMaxMs=directWriting?360_000:600_000;
    const hardMs = Math.min(opts.writingHardLimitMs ?? hardMaxMs, hardMaxMs);
    const maxIdleMs = Math.max(idleMs, Math.min(opts.writingMaxIdleMs ?? 210_000, hardMs));
    const start = Date.now();
    const streamId = crypto.randomUUID();
    const socket = new WebSocket(this.mux.url, {
      headers: { "x-dsh-internal": this.mux.internalSecret },
      handshakeTimeout: Math.min(idleMs, 15_000),
    });
    let terminal = false;
    let promptSent = false;
    let promptAccepted = false;
    let dead = false;
    let lastObservedAt: number | undefined;
    let observedTextChars = 0;
    let observedReasoningEvents = 0;
    let observedToolEvents = 0;
    let running: boolean | undefined;
    let progressGeneration = 0;
    let idleTimer: ReturnType<typeof setTimeout> | undefined;
    const queue: FollowFrame[] = [];
    let wake: (() => void) | undefined;
    const push = (frame: FollowFrame) => {
      if (dead) return;
      queue.push(frame);
      wake?.();
    };
    const next = () => new Promise<FollowFrame>(resolve => {
      if (queue.length) resolve(queue.shift()!);
      else wake = () => { wake = undefined; resolve(queue.shift()!); };
    });
    const fail = (message: string, timeout = false) =>
      push({kind:"fail", error:timeout ? new DshTurnTimeoutError(message) : new DshNativeError(message)});
    const notify = (phase: NativeTurnProgress["phase"], event?: NativeTurnProgress["event"]) => {
      try { opts.onProgress?.({
        phase,event,elapsedMs:Date.now()-start,observedTextChars,
        observedReasoningEvents,observedToolEvents,lastObservedAt,running,
      }); } catch { /* progress observer cannot change execution */ }
    };
    const scheduleIdle = () => {
      if (idleTimer) clearTimeout(idleTimer);
      const boundary = lastObservedAt ?? start;
      const generation = progressGeneration;
      idleTimer = setTimeout(async () => {
        if (dead || terminal) return;
        if (!promptSent) { fail("DSH 流式连接或会话快照超时", true); return; }
        // Exactly one read-only liveness check at the idle boundary. Native
        // running=true is not a model token and does not refresh progress.
        let status: Awaited<ReturnType<DshNativeClient["writingSessionState"]>> | undefined;
        try { status = await this.writingSessionState(sessionId); } catch { /* unknown */ }
        if (dead || terminal || generation !== progressGeneration) return;
        running = status?.running;
        notify("waiting","running-status");
        if(status?.inputRequired){fail("DSH 会话正在等待额外输入，不能自动完成");return;}
        const remaining = maxIdleMs - (Date.now() - boundary);
        if (running === true && remaining > 0) {
          idleTimer = setTimeout(() => fail("DSH 会话仍运行，但超过静默等待上限，未收到新的流式事件", true), remaining);
        } else {
          fail(running === false ? "DSH 会话停止，但未收到完成事件" : "DSH 长时间未收到流式进展，无法确认会话状态", true);
        }
      }, idleMs);
    };
    const observe = (phase: NativeTurnProgress["phase"], event: NativeTurnProgress["event"]) => {
      lastObservedAt = Date.now();
      progressGeneration++;
      scheduleIdle();
      notify(phase,event);
    };
    const hardTimer = setTimeout(() => fail("DSH 生成达到总时间上限，未收到完整结果", true), hardMs);
    let awaitingPong = false;
    // Transport health is separate from progress: pong never refreshes idle.
    const pingTimer = setInterval(() => {
      if (dead || socket.readyState !== WebSocket.OPEN) return;
      if (awaitingPong) { fail("DSH 流式连接未响应传输探测"); return; }
      awaitingPong = true;
      socket.ping();
    }, 15_000);
    socket.on("pong", () => { awaitingPong = false; });
    socket.on("message",raw => {
      let frame: { type?: string; streamId?: string; value?: unknown };
      try { frame = JSON.parse(String(raw)); } catch { return; }
      if (frame.streamId !== streamId) return;
      if (frame.type === "item") push({kind:"item",value:frame.value});
      else if (frame.type === "error") fail("DSH 流式通道返回错误");
      else if (frame.type === "end") push({kind:"end"});
    });
    socket.on("error",() => fail("DSH 流式连接失败"));
    socket.on("close",() => push({kind:"end"}));
    const opened = new Promise<void>((resolve,reject) => {
      socket.once("open",resolve);
      socket.once("error",() => reject(new DshNativeError("DSH 流式连接无法建立")));
      socket.once("close",() => reject(new DshNativeError("DSH 流式连接在建立前关闭")));
    });
    const onAbort = () => {
      fail("生成已取消");
      if (socket.readyState === WebSocket.CONNECTING) socket.terminate();
    };
    opts.signal?.addEventListener("abort",onAbort,{once:true});
    let revision = -1;
    let cursor = -1;
    let turn: number | undefined;
    let step: number | undefined;
    let active: {id:string;nextIndex:number;turn:number;step:number;text:string;settledSeq?:number} | undefined;
    let settledText = false;
    notify("connecting");
    scheduleIdle();
    try {
      await opened;
      opts.signal?.throwIfAborted();
      socket.send(JSON.stringify({
        type:"open",streamId,endpoint:"session/follow",
        payload:{args:{request:{address:{kind:"session",sessionId},assistantStream:true}}},
      }));
      for (;;) {
        const f=await next();
        if(f.kind==="fail") throw f.error;
        if(f.kind==="end") throw new DshNativeError("DSH 流在快照前结束");
        if(!isSnapshot(f.value)) continue;
        const snap=f.value as {cursor?:number;assistantStream?:{revision?:number;activeAttempt?:unknown}};
        if(!Number.isSafeInteger(snap.cursor)||!Number.isSafeInteger(snap.assistantStream?.revision))
          throw new DshNativeError("DSH 未提供所需的原生实时流能力");
        if(snap.assistantStream?.activeAttempt)
          throw new DshNativeError("该原生会话仍有未结束的模型尝试");
        cursor=snap.cursor!;
        revision=snap.assistantStream!.revision!;
        observe("queued","snapshot");
        break;
      }
      opts.signal?.throwIfAborted();
      // A resumed dedicated job may still be settling an earlier turn.
      // Never enqueue then cancel a turn which was not ours.
      const beforePrompt=await this.writingSessionState(sessionId);
      if(beforePrompt.running||beforePrompt.queued||beforePrompt.inputRequired)throw new DshNativeError("原生会话仍在运行或存在待处理输入，请等待上一轮停止");
      opts.signal?.throwIfAborted();
      promptSent=true;
      await this.rpc("session/prompt",{
        requestId:crypto.randomUUID(),sessionId,mode:"queue",
        content:[{type:"text",text}],clientTimeZone:Intl.DateTimeFormat().resolvedOptions().timeZone,
      });
      promptAccepted=true;
      for (;;) {
        opts.signal?.throwIfAborted();
        const f=await next();
        if(f.kind==="fail") throw f.error;
        if(f.kind==="end") throw new DshNativeError("DSH 流式连接在写作完成前中断");
        const value=f.value as {
          type?:string;
          frame?:{
            type?:string;attemptId?:string;revision?:number;index?:number;turn?:number;step?:number;startedAfterSeq?:number;
            chunk?:{type?:string;text?:string;argumentsDelta?:string};
            outcome?:{kind?:string;eventType?:string;seq?:number};
          };
          event?:{type?:string;seq?:number;data?:{
            turn?:number;step?:number;interrupted?:boolean;reason?:{kind?:string};
            message?:{content?:Array<{type?:string;text?:string}>};
          }};
        };
        if(value?.type==="assistant-stream"&&value.frame) {
          const a=value.frame;
          if(!Number.isSafeInteger(a.revision)||!a.attemptId) throw new DshNativeError("DSH 实时帧缺少身份");
          // DSH attached Agent lifecycle may restart its live revision at 1.
          // Only adopt a new start belonging to the just-observed turn/step.
          if(a.type==="start"&&a.revision===1&&revision>0&&!active&&(!directWriting||!settledText)&&a.turn===turn&&a.step===step&&Number.isSafeInteger(a.startedAfterSeq)&&a.startedAfterSeq!>=cursor)revision=0;
          if(a.revision!<=revision) continue; // duplicate, not progress
          if(a.revision!==revision+1) throw new DshNativeError("DSH 实时流序号不连续");
          revision=a.revision;
          if(a.type==="start") {
            if(turn===undefined||a.turn!==turn||a.step!==step||active||!Number.isSafeInteger(a.startedAfterSeq)||a.startedAfterSeq!<cursor)
              throw new DshNativeError("DSH 模型尝试与当前写作步骤不一致");
            if(directWriting&&settledText) throw new DshNativeError("直接写作意外产生第二次模型输出");
            active={id:a.attemptId,nextIndex:0,turn:a.turn!,step:a.step!,text:""};
            observe("running","attempt-start");
          } else if(a.type==="chunk") {
            if(!active||a.attemptId!==active.id||a.index!==active.nextIndex++)
              throw new DshNativeError("DSH 实时输出帧不完整");
            const chunk=a.chunk;
            if(chunk?.type==="text-delta"&&typeof chunk.text==="string"&&chunk.text) {
              active.text+=chunk.text;
              observedTextChars+=chunk.text.length;
              observe("output","text-delta");
              yield chunk.text;
            } else if(chunk?.type==="reasoning-delta"&&typeof chunk.text==="string"&&chunk.text) {
              observedReasoningEvents++;
              observe("running","reasoning-delta");
            } else if(chunk?.type==="tool-call-delta") {
              observedToolEvents++;
              observe("tool","tool-delta");
              if(directWriting)throw new DshNativeError("直接写作意外请求工具，已停止");
            } else if(chunk?.type==="usage") observe("running","usage");
            // block-start/end/finish contain no new content; no timer refresh.
          } else if(a.type==="end") {
            if(!active||a.attemptId!==active.id||a.index!==active.nextIndex)
              throw new DshNativeError("DSH 模型尝试结算不完整");
            if(a.outcome?.kind==="committed"&&a.outcome.eventType==="assistant/message") {
              if(a.outcome.seq!==active.settledSeq) throw new DshNativeError("DSH 实时输出尚未持久结算");
            } else if(active.text) {
              // Never concatenate abandoned/retried output with a new response.
              throw new DshNativeError("模型尝试已中断，已显示的草稿片段尚未核验");
            }
            active=undefined;
            observe("running","attempt-end");
          }
          continue;
        }
        const ev=value?.type==="event"?value.event:undefined;
        if(!ev||!Number.isSafeInteger(ev.seq)||ev.seq!<=cursor) continue;
        cursor=ev.seq!;
        if(ev.type==="turn/start") {
          if(turn!==undefined||!Number.isSafeInteger(ev.data?.turn)) throw new DshNativeError("原生会话出现非本次写作轮次");
          turn=ev.data!.turn;
          running=true;
          observe("running","turn-start");
          continue;
        }
        if(turn===undefined||ev.data?.turn!==turn) continue;
        if(ev.type==="step/start") {
          step=ev.data.step;
          observe("running","step-start");
        } else if(ev.type==="tool/call"||ev.type==="tool/result") {
          observedToolEvents++;
          observe("tool",ev.type==="tool/call"?"tool-call":"tool-result");
          if(directWriting)throw new DshNativeError("直接写作意外调用工具，已停止");
        } else if(ev.type==="assistant/message") {
          const settled=(ev.data.message?.content??[]).filter(b=>b.type==="text"&&typeof b.text==="string").map(b=>b.text).join("");
          if(!active||active.turn!==ev.data.turn||active.step!==ev.data.step||active.settledSeq!==undefined)
            throw new DshNativeError("DSH 持久消息与实时模型尝试不一致");
          if(!settled.startsWith(active.text)) throw new DshNativeError("DSH 实时正文与最终正文不一致");
          const suffix=settled.slice(active.text.length);
          active.text=settled;
          active.settledSeq=ev.seq;
          if(suffix) observedTextChars+=suffix.length;
          settledText=settledText||!!settled&&!ev.data.interrupted;
          observe(settled?"output":"running","assistant-message");
          if(suffix) yield suffix;
          if(ev.data.interrupted) throw new DshNativeError("DSH 模型输出中断，草稿片段尚未核验");
        } else if(ev.type==="step/end") {
          observe("running","step-end");
        } else if(ev.type==="turn/end") {
          terminal=true;
          running=false;
          notify("finished","turn-end");
          if(ev.data.reason?.kind!=="completed") throw new DshNativeError("DSH 生成未正常结束");
          if(active||!settledText) throw new DshEmptyTurnError("DSH 未返回完整结算的普通正文");
          break;
        }
      }
    } finally {
      dead=true;
      if(idleTimer)clearTimeout(idleTimer);
      clearTimeout(hardTimer);
      clearInterval(pingTimer);
      opts.signal?.removeEventListener("abort",onAbort);
      if(!terminal&&socket.readyState===WebSocket.OPEN)socket.send(JSON.stringify({type:"cancel",streamId}));
      // A failed/ambiguous prompt RPC does not prove ownership of a running
      // native turn. Do not cancel some other turn on an uncertain admission.
      if(!terminal&&promptAccepted&&opts.cancelOnAbort) {
        try{await this.rpc("session/cancel",{sessionId});}catch{/* original failure retained */}
      }
      socket.close();
    }
  }
}
