import { createHash, randomUUID } from "node:crypto";
import path from "node:path";
import { DesktopSdkClient } from "@/server/desktop-sdk/client.mjs";
import { appDbPath } from "@/lib/env";
import { getAiEnabled, getAiEpoch } from "@/lib/settings/ai";
import { vaultContext } from "./vault-context";
import type { AgentGateway, AgentTool, AgentChatOptions } from "./gateway";
import { credentialStorage } from "./sdk-credential-ipc";
import type { Domain } from "@/lib/mode";

export interface SdkHistory {
  domain: Domain;
  from: string;
  to: string;
  notes: Array<{ date: string; text: string }>;
}
export interface SdkJobContext { history: SdkHistory; root: string }
type SdkClient = InstanceType<typeof DesktopSdkClient>;
type Job = { scoped:boolean; writing?:boolean; active?:boolean; epoch?:number; client: SdkClient; generation: string; domain: Domain; fingerprint: string; history: string; controller: AbortController; };
type State = {key?: string; model: string; jobs: Map<string, Job>; cancelled:Map<string,number>; supported:boolean; remembered:boolean; unreadable?:boolean; initialized?:Promise<void>;configuration?:Promise<void>; connectionVerified?:string};
const shared = globalThis as typeof globalThis & { __workasisDesktopSDK?: State };
const state = (): State => shared.__workasisDesktopSDK ??= { model: "deepseek-flash", jobs: new Map(),cancelled:new Map(),supported:false,remembered:false };
export const desktopSdkEnabled = () => process.env.AGENT_BACKEND === "desktop-sdk";
function key() { return state().key ?? process.env.WORKASIS_DEEPSEEK_API_KEY ?? ""; }
export function desktopSdkConfiguration() { return { configured: !!key(), model: state().model, secureStorage:state().supported, remembered:state().remembered, unreadable:state().unreadable??false, connectionVerified:desktopSdkConnectionVerified() }; }
export async function initializeDesktopSdkCredentials() {
  if(!desktopSdkEnabled()) return;
  const current=state();
  current.initialized ??= (async()=>{
    try{
      const stored=await credentialStorage("load");
      current.supported=stored.supported;current.remembered=stored.remembered;current.unreadable=stored.unreadable;
      if(stored.credential){current.key=stored.credential.key;current.model=stored.credential.model;}
    }catch{ current.supported=false; }
  })();
  await current.initialized;
}
export function desktopSdkFingerprint() {
  return createHash("sha256").update(JSON.stringify([state().model,key()])).digest("hex");
}
export function desktopSdkConnectionVerified(): boolean {
  return !!key() && !state().configuration && state().connectionVerified === desktopSdkFingerprint();
}

/** Explicit setup probe: one fixed canary, never a normal chat or a vault-backed session.
 * It deliberately works while AI is disabled. No user-provided prompt or source data
 * enter this operation, and a config switch/clear cancels it with the other SDK jobs.
 */
export async function testDesktopSdkConnection(signal?: AbortSignal): Promise<{ model: string }> {
  await initializeDesktopSdkCredentials();
  const current = state();
  if (current.configuration || !key()) throw new Error("请先配置 API Key");
  const fingerprint = desktopSdkFingerprint();
  const model = current.model;
  const controller = new AbortController();
  const id = `health:${randomUUID()}`;
  const turnSignal = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
  // One probe at a time, and no unbounded standalone jobs.
  if (current.jobs.size >= 4 || [...current.jobs.keys()].some(job => job.startsWith("health:"))) {
    throw new Error("AI 连接测试正忙");
  }
  turnSignal.throwIfAborted();
  current.connectionVerified = undefined;
  const history: SdkHistory = { domain: "life", from: "0000-01-01", to: "0000-01-01", notes: [] };
  const client = new DesktopSdkClient({
    key: key(), model, history,
    ...(process.env.WORKASIS_SDK_SELFTEST === "1" ? {testPreload:path.resolve("tests/desktop-sdk/provider.cjs")} : {}),
  });
  const job: Job = { scoped:false, client, generation:"", domain:"life", fingerprint, history:"", controller };
  current.jobs.set(id, job);
  try {
    const reply = await client.turn("只回复 ok，不读取任何资料", turnSignal);
    turnSignal.throwIfAborted();
    if (current.configuration || desktopSdkFingerprint() !== fingerprint || current.jobs.get(id) !== job)
      throw new Error("连接配置已变化，请重新测试");
    if (!reply.trim()) throw new Error("模型未返回内容");
    current.connectionVerified = fingerprint;
    return { model };
  } finally {
    if (current.jobs.get(id) === job) current.jobs.delete(id);
    await client.close().catch(() => {});
  }
}

export async function configureDesktopSdk(value: string, model: string, remember=false) {
  const current=state();
  const next=(current.configuration??Promise.resolve()).catch(()=>{}).then(()=>applyDesktopSdkConfiguration(value,model,remember));
  current.configuration=next;
  try{await next;}finally{if(current.configuration===next)current.configuration=undefined;}
}
async function applyDesktopSdkConfiguration(value: string, model: string, remember:boolean) {
  if (!["deepseek-flash","deepseek-v4-pro"].includes(model) || value.length > 512 || /[\r\n\0]/.test(value)) throw new Error("无效的 SDK 配置");
  await initializeDesktopSdkCredentials();
  const nextKey=value.trim();
  if(remember&&!nextKey) throw new Error("不能记住空凭据");
  // A failed secure write leaves the previous configured key untouched.
  await cancelDesktopSdk();
  const status=await credentialStorage(remember?"save":"clear",remember?{key:nextKey,model}:undefined);
  state().supported=status.supported;state().remembered=status.remembered;state().unreadable=false;
  state().key = nextKey;
  state().model = model;
  state().connectionVerified = undefined;
}
export async function cancelDesktopSdk() {
  const jobs = Array.from(state().jobs.entries());
  for (const [id, job] of jobs) { state().jobs.delete(id); if(job.scoped) state().cancelled.set(id,Date.now()); job.controller.abort(); }
  await Promise.all(jobs.map(([,job])=>job.client.close().catch(()=>{})));
}

export class DesktopSdkGateway implements AgentGateway {
  registerTools(_tools: AgentTool[]): void { /* SDK exposes only fixed, read-only snapshot MCP. */ }
  async closeSession(sessionId: string): Promise<void> {
    const job = state().jobs.get(sessionId);
    if (job) { state().jobs.delete(sessionId); await job.client.close(); }
  }
  async *chat(sessionId: string, message: string, domain: Domain = "life", signal?: AbortSignal, options?: AgentChatOptions): AsyncIterable<string> {
    const db = appDbPath();
    if ((options?.root === undefined) !== (options?.history === undefined) || options?.root === "") throw new Error("AI 任务数据范围不完整");
    const scope = options?.root && options.history ? {root:options.root,history:options.history} : undefined;
    const writing = options?.writingStream === true;
    if (writing && (domain !== "work" || !sessionId.startsWith("writing-direct-") || !scope || scope.history.notes.length)) throw new Error("直接写作必须使用工作域冻结资料，不能调用历史工具");
    const retained = !!scope || writing;
    for(const [id,at] of state().cancelled) if(Date.now()-at>10*60_000) state().cancelled.delete(id);
    if (state().cancelled.has(sessionId)||state().configuration) throw new Error("AI 任务已取消或正在切换配置");
    if (!getAiEnabled(db) || !key()) throw new Error("请在设置中心配置并开启桌面 AI");
    const context = vaultContext(db);
    if (!context.ready || context.switching || (scope && path.resolve(scope.root) !== path.resolve(context.root))) throw new Error("当前目录 AI 暂停");
    if (scope && scope.history.domain !== domain) throw new Error("AI 任务数据域不一致");
    const fingerprint = desktopSdkFingerprint();
    const epoch = getAiEpoch(db);
    const controller = new AbortController();
    const history = scope?.history ?? {domain,from:"0000-01-01",to:"0000-01-01",notes:[]};
    const snapshot = createHash("sha256").update(JSON.stringify(history)).digest("hex");
    let job = state().jobs.get(sessionId);
    if(job?.active)throw new Error("当前 AI 会话仍在生成，请等待本轮结束");
    const current = () => {
      const now = vaultContext(db);
      return now.ready && !now.switching && now.generation===context.generation &&
        !state().configuration && getAiEnabled(db) && getAiEpoch(db)===epoch && desktopSdkFingerprint()===fingerprint;
    };
    let timer: ReturnType<typeof setInterval> | undefined;
    let completed=false;
    try {
      signal?.throwIfAborted();
      if (!current()) throw new Error("当前 AI 任务已失效");
      if (job && (!!job.writing!==writing || job.generation!==context.generation || job.epoch!==epoch || job.domain!==domain || job.fingerprint!==fingerprint || job.history!==snapshot)) {
        await this.closeSession(sessionId); throw new Error("AI 会话的数据范围已变化，请重新生成");
      }
      if (!job) {
        if (state().jobs.size>=4) throw new Error("桌面 AI 正忙，请等待当前任务完成");
        job={scoped:retained,writing,epoch,client:new DesktopSdkClient({key:key(),model:state().model,history,writing,...(process.env.WORKASIS_SDK_SELFTEST === "1" ? {testPreload:path.resolve("tests/desktop-sdk/provider.cjs")} : {})}),generation:context.generation,domain,fingerprint,history:snapshot,controller};
        state().jobs.set(sessionId,job);
      }
      const active = job;active.active=true;
      timer=setInterval(()=>{try{if (!current()) active.controller.abort();}catch{active.controller.abort();}},250);
      const turnSignal=signal?AbortSignal.any([signal,job.controller.signal]):job.controller.signal;
      // A bounded private queue carries genuine deltas as they arrive, never
      // slices a completed answer. Completion is still gated by the durable
      // turn/end, immutable history and vault/config fences.
      const queue: string[]=[];
      let wake: (()=>void)|undefined;
      let done=false;
      let failure: unknown;
      const notify=()=>{const w=wake;wake=undefined;w?.();};
      const running=job.client.turn(message,turnSignal,{
        onText(chunk){ queue.push(chunk);notify(); },
        onProgress(progress){ if(!turnSignal.aborted&&current())options?.onProgress?.(progress); },
      }).then(()=>{done=true;notify();},error=>{failure=error;done=true;notify();});
      try {
        for (;;) {
          turnSignal.throwIfAborted();
          if(!current()) throw new Error("AI 任务数据目录或配置已变化");
          if(done&&failure) throw failure;
          const chunk=queue.shift();
          if(chunk!==undefined){yield chunk;continue;}
          if(done)break;
          await new Promise<void>(resolve=>{wake=resolve;});
        }
        await running;
        turnSignal.throwIfAborted();
        if(!current()) throw new Error("AI 任务数据目录或配置已变化");
        completed=true;
      } finally {
        // Async iterator abandoned by consumer: terminate only our private
        // process, not another user's session and never save a partial result.
        if(!done){active.controller.abort();await running;}
      }
    } catch (error) {
      await this.closeSession(sessionId).catch(()=>{});
      throw error;
    } finally {
      clearInterval(timer);
      if(job)job.active=false;
      if (!retained||!completed) await this.closeSession(sessionId).catch(()=>{});
    }
  }
}
