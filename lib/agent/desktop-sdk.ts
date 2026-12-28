import { createHash } from "node:crypto";
import path from "node:path";
import { DesktopSdkClient } from "@/server/desktop-sdk/client.mjs";
import { appDbPath } from "@/lib/env";
import { getAiEnabled, getAiEpoch } from "@/lib/settings/ai";
import { vaultContext } from "./vault-context";
import type { AgentGateway, AgentTool } from "./gateway";
import type { Domain } from "@/lib/mode";

export interface SdkHistory {
  domain: Domain;
  from: string;
  to: string;
  notes: Array<{ date: string; text: string }>;
}
export interface SdkJobContext { history: SdkHistory; root: string }
type SdkClient = InstanceType<typeof DesktopSdkClient>;
type Job = { client: SdkClient; generation: string; domain: Domain; fingerprint: string; history: string; controller: AbortController; };
type State = {key?: string; model: string; jobs: Map<string, Job>};
const shared = globalThis as typeof globalThis & { __workasisDesktopSDK?: State };
const state = (): State => shared.__workasisDesktopSDK ??= { model: "deepseek-flash", jobs: new Map() };
export const desktopSdkEnabled = () => process.env.AGENT_BACKEND === "desktop-sdk";
function key() { return state().key ?? process.env.WORKASIS_DEEPSEEK_API_KEY ?? ""; }
export function desktopSdkConfiguration() { return { configured: !!key(), model: state().model }; }
export function desktopSdkFingerprint() {
  return createHash("sha256").update(JSON.stringify([state().model,key()])).digest("hex");
}
export async function configureDesktopSdk(value: string, model: string) {
  if (!["deepseek-flash","deepseek-v4-pro"].includes(model) || value.length > 512 || /[\r\n\0]/.test(value)) throw new Error("无效的 SDK 配置");
  await cancelDesktopSdk();
  state().key = value.trim();
  state().model = model;
}
export async function cancelDesktopSdk() {
  const jobs = Array.from(state().jobs.entries());
  for (const [id, job] of jobs) { state().jobs.delete(id); job.controller.abort(); }
  await Promise.all(jobs.map(([,job])=>job.client.close().catch(()=>{})));
}

export class DesktopSdkGateway implements AgentGateway {
  registerTools(_tools: AgentTool[]): void { /* SDK exposes only fixed, read-only snapshot MCP. */ }
  async closeSession(sessionId: string): Promise<void> {
    const job = state().jobs.get(sessionId);
    if (job) { state().jobs.delete(sessionId); await job.client.close(); }
  }
  async *chat(sessionId: string, message: string, domain: Domain = "life", signal?: AbortSignal, scope?: SdkJobContext): AsyncIterable<string> {
    const db = appDbPath();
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
    const current = () => {
      const now = vaultContext(db);
      return now.ready && !now.switching && now.generation===context.generation &&
        getAiEnabled(db) && getAiEpoch(db)===epoch && desktopSdkFingerprint()===fingerprint;
    };
    let timer: ReturnType<typeof setInterval> | undefined;
    try {
      signal?.throwIfAborted();
      if (!current()) throw new Error("当前 AI 任务已失效");
      if (job && (job.generation!==context.generation || job.domain!==domain || job.fingerprint!==fingerprint || job.history!==snapshot)) {
        await this.closeSession(sessionId); throw new Error("AI 会话的数据范围已变化，请重新生成");
      }
      if (!job) {
        if (state().jobs.size>=4) throw new Error("桌面 AI 正忙，请等待当前任务完成");
        job={client:new DesktopSdkClient({key:key(),model:state().model,history,...(process.env.WORKASIS_SDK_SELFTEST === "1" ? {testPreload:path.resolve("tests/desktop-sdk/provider.cjs")} : {})}),generation:context.generation,domain,fingerprint,history:snapshot,controller};
        state().jobs.set(sessionId,job);
      }
      const active = job;
      timer=setInterval(()=>{try{if (!current()) active.controller.abort();}catch{active.controller.abort();}},250);
      const turnSignal=signal?AbortSignal.any([signal,job.controller.signal]):job.controller.signal;
      const result=await job.client.turn(message,turnSignal);
      turnSignal.throwIfAborted();
      if(!current()) throw new Error("AI 任务数据目录或配置已变化");
      // Publish only a completed, correlated turn. No partial failed model text
      // can be saved as an AI result.
      yield result;
    } catch (error) {
      await this.closeSession(sessionId).catch(()=>{});
      throw error;
    } finally {
      clearInterval(timer);
      if (!scope) await this.closeSession(sessionId).catch(()=>{});
    }
  }
}
