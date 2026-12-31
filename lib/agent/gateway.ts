/**
 * AgentGateway 窄接口（spec §2 决策3 / §5）：Next.js 后端只依赖这个接口，
 * dsh 仅为一个实现，将来可替换而不动 UI 与工具层。
 *
 * 实现选择由环境变量 AGENT_BACKEND 决定：
 * - 缺省 / "mock"：内置 mock，流式回显，供 UI 与工具层测试;
 * - "dsh"：经认证代理(DSH_PROXY_URL)调用 dsh 原生 web 运行时,
 *   模型权威 = 用户原生选择;运行不可达/全局开关关闭时抛错,
 *   各消费者已有确定性降级(模板/手写/跳过),绝不用 mock 冒充真实输出。
 */

import { appDbPath } from "@/lib/env";
import { getNativeClient } from "@/lib/agent/native";
import { nativeSessionFor } from "@/lib/agent/native-session";
import type { DshNativeClient, NativeWritingStreamOptions } from "@/lib/agent/dsh-native";
export type { NativeTurnProgress, NativeWritingStreamOptions } from "@/lib/agent/dsh-native";
import { getAiEnabled } from "@/lib/settings/ai";
import { setSessionDomain, vaultContext } from "@/lib/agent/vault-context";
import { DesktopSdkGateway, type SdkHistory } from "./desktop-sdk";
import type { Domain } from "@/lib/mode";

export interface AgentTool {
  name: string;
  description: string;
  /** JSON Schema 参数定义 */
  parameters: Record<string, unknown>;
  run(args: Record<string, unknown>): Promise<unknown>;
}

export interface AgentChatOptions extends NativeWritingStreamOptions { root?: string; history?: SdkHistory }

export interface AgentGateway {
  /**
   * 流式回复：逐段 yield 增量文本，拼接即完整回复。
   * `domain` 决定这次会话读哪一域的规则文档，缺省 Life。
   */
  chat(sessionId: string, message: string, domain?: Domain, signal?: AbortSignal, options?: AgentChatOptions): AsyncIterable<string>;
  closeSession?(sessionId: string): Promise<void>;
  /** 注册工具集（dsh 插件回调 Next.js 单写者 API，#16 填充） */
  registerTools(tools: AgentTool[]): void;
}

/** mock 实现：固定文案逐段流式输出；记录已注册工具供测试断言。 */
export class MockAgentGateway implements AgentGateway {
  readonly tools: AgentTool[] = [];
  private readonly chunkSize: number;

  constructor(options?: { chunkSize?: number }) {
    this.chunkSize = options?.chunkSize ?? 6;
  }

  registerTools(tools: AgentTool[]): void {
    this.tools.push(...tools);
  }

  async *chat(_sessionId: string, message: string, _domain?: Domain): AsyncIterable<string> {
    const reply = `mock 回复：收到「${message}」。接入 dsh 后我就能真正帮你打卡、记小记、查进度了。`;
    for (let i = 0; i < reply.length; i += this.chunkSize) {
      yield reply.slice(i, i + this.chunkSize);
    }
  }
}

let cached: AgentGateway | null = null;

/**
 * 原生实现:经认证代理(内部服务凭据)调用单 dsh web 运行时。
 * - 应用 sessionId 映射到一个原生会话(app.db),保留各自上下文;
 * - 全局开关关闭时抛错(第二道检查,第一道在 dsh 认证代理);
 * - 经 session/follow 逐 delta 产出 turn 回复。
 */
export class NativeAgentGateway implements AgentGateway {
  readonly tools: AgentTool[] = [];
  private readonly pendingTurns = new Map<string, Promise<void>>();
  private readonly client?: DshNativeClient;
  private readonly appDb?: string;
  private readonly enabled?: () => boolean;

  constructor(options?: { client?: DshNativeClient; appDb?: string; enabled?: () => boolean }) {
    this.client = options?.client;
    this.appDb = options?.appDb;
    this.enabled = options?.enabled;
  }

  registerTools(tools: AgentTool[]): void {
    // 领域工具经应用写者 + 原生审批接入(gate 7);先记录供测试断言
    this.tools.push(...tools);
  }

  async *chat(sessionId: string, message: string, domain: Domain = "life", signal?: AbortSignal, options?: AgentChatOptions): AsyncIterable<string> {
    signal?.throwIfAborted();
    const appDb = this.appDb ?? appDbPath();
    const enabled = this.enabled ?? (() => getAiEnabled(appDb));
    if (!enabled()) throw new Error("AI 已全局关闭,可在设置中心开启");
    const client = this.client ?? getNativeClient();
    const context = vaultContext(appDb);
    if (!context.ready || context.switching) throw new Error(context.error ?? "当前目录 AI 暂停");
    const mapping = `${context.generation}:${sessionId}`;
    const key = JSON.stringify([appDb, mapping]);
    const previous = this.pendingTurns.get(key) ?? Promise.resolve();
    let release!: () => void;
    const tail = previous.then(() => new Promise<void>((resolve) => { release = resolve; }));
    this.pendingTurns.set(key, tail);
    await previous;
    try {
      signal?.throwIfAborted();
      const current = vaultContext(appDb);
      if (!enabled() || !current.ready || current.switching || current.generation !== context.generation) {
        throw new Error("当前目录 AI 暂停");
      }
      const writing=domain==="work"&&sessionId.startsWith("writing-");
      if(options?.writingStream&&!writing)throw new Error("直接写作流仅允许独立工作写作会话");
      const nativeId = await nativeSessionFor(appDb, mapping, () => client.createSession());
      setSessionDomain(appDb, nativeId, domain);
      signal?.throwIfAborted();
      const live=!!(options?.writingStream||options?.streamMode);
      const ownedCancel=writing||options?.cancelOnAbort===true;
      yield* (signal||ownedCancel||live ? client.runTurnStreaming(nativeId, message, {
        ...(signal?{signal}:{}),...(live?options:{}),
        ...(ownedCancel?{cancelOnAbort:true}:{}),
      }) : client.runTurnStreaming(nativeId, message));
    } finally {
      release();
      if (this.pendingTurns.get(key) === tail) this.pendingTurns.delete(key);
    }
  }
}

/** 取当前配置的 Agent 后端;后端未接入时抛错（路由层转 503）。 */
export function getGateway(): AgentGateway {
  const backend = process.env.AGENT_BACKEND ?? "mock";
  if (backend === "desktop-sdk") {
    cached ??= new DesktopSdkGateway();
    return cached;
  }
  if (backend === "mock") {
    cached ??= new MockAgentGateway();
    return cached;
  }
  if (backend === "dsh") {
    cached ??= new NativeAgentGateway();
    return cached;
  }
  throw new Error(`Agent 后端「${backend}」尚未接入`);
}

/** 仅测试用：重置缓存的实现单例。 */
export function resetGatewayForTest(): void {
  cached = null;
}
