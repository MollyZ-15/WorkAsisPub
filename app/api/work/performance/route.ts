import { z } from "zod";
import {encodeStreamEvent} from "@/lib/agent/stream-events";
import { VaultStore } from "@/lib/vault/store";
import { appDbPath, vaultPath } from "@/lib/env";
import { isSameOrigin } from "@/lib/same-origin";
import { getAiEnabled } from "@/lib/settings/ai";
import { getGateway } from "@/lib/agent/gateway";
import { withAiBusinessExecution } from "@/lib/agent/execution";
import { collectEvidence, loadStyles, selectEvidence, styleFiles, writingGoals } from "@/lib/performance/evidence";
import { extractLedger, freshSession, generateDraft, type ModelCall } from "@/lib/performance/generate";
import { periodSchema, requestSchema, goalSelectionSchema, modes } from "@/lib/performance/schema";
import { listLedgers, loadLedger, saveDraft, saveLedger } from "@/lib/performance/archive";

import {listWritingDrafts,loadWritingDraft,assertVerifiedWritingSave} from "@/lib/performance/writing-job";
import {runWritingSkill,type SkillProgress,type WritingPreview} from "@/lib/performance/writing-runner";
import { listWritingDocuments, readWritingDocument, updateWritingDocument, createWritingDocument, relatedWritingHistory } from "@/lib/performance/history";

import { scopeArchiveSources } from "@/lib/performance/archive-evidence";
import { readWritingPrompt, writeWritingPrompt } from "@/lib/performance/prompts";

export const dynamic = "force-dynamic";
const reply = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
function errorReply(error: unknown, status = 400) {
  return reply({ error: error instanceof z.ZodError ? "输入结构不合法，请检查日期、字数和必填项" : error instanceof Error ? error.message : "操作失败" }, status);
}

export async function GET(request: Request) {
  try {
    const params = new URL(request.url).searchParams;
    const store = new VaultStore(vaultPath());
    if (params.has("ledger")) return reply({ ledger: await loadLedger(store, params.get("ledger") ?? "") });
    if(params.has("drafts"))return reply({drafts:listWritingDrafts(appDbPath(),z.enum(modes).parse(params.get("drafts")))});
    if(params.has("draftJob"))return reply(loadWritingDraft(appDbPath(),z.string().uuid().parse(params.get("draftJob")),z.enum(modes).parse(params.get("mode"))));
    if(params.has("prompt")) return reply(await readWritingPrompt(store,z.enum(modes).parse(params.get("prompt"))));
    if(params.has("history")) return reply(await listWritingDocuments(store));
    if(params.has("document")) return reply(await readWritingDocument(store,params.get("document") ?? ""));
    if(params.has("goals")) return reply(await writingGoals(store));
    const period = periodSchema.parse({ from: params.get("from"), to: params.get("to") });
    if(params.has("summary")) {
      const goals=goalSelectionSchema.parse(params.getAll("goal"));
      const result=await collectEvidence(store,period,goals);
      const archive=await relatedWritingHistory(store,period,"",[],false,true,false);
      const archiveSources=scopeArchiveSources(archive.evidence,goals,(await writingGoals(store)).goals,result.sources);
      const counts={ task:0,achievement:0,review:0,archive:archiveSources.length };
      for(const source of result.sources) if(source.kind==="task"||source.kind==="achievement"||source.kind==="review") counts[source.kind]++;
      return reply({counts,total:result.sources.length+archiveSources.length,warnings:[...result.warnings,...archive.warnings]});
    }
    const [result, styles, ledgers] = await Promise.all([collectEvidence(store, period), styleFiles(store), listLedgers(store)]);
    return reply({ ...result, styles, ledgers });
  } catch (error) { return errorReply(error); }
}

export async function POST(request: Request) {
  if (!isSameOrigin(request)) return reply({ error: "请求来源不合法" }, 403);
  let body: z.infer<typeof requestSchema>;
  try {
    const raw = await request.text();
    if (raw.length > 450_000) throw new Error("请求过大，请分批整理");
    body = requestSchema.parse(JSON.parse(raw));
  } catch (error) { return errorReply(error); }

  const store = new VaultStore(vaultPath());
  try {
    if(body.action === "savePrompt") return reply(await writeWritingPrompt(store,body.mode,body.etag,body.content));
    if(body.action === "saveDocument"){if(body.generated){if(!body.jobId)throw Error("AI 草稿尚未完成核验，不能归档");assertVerifiedWritingSave(appDbPath(),body.jobId,body.mode,body.period,body.content,body.manuallyEdited);}return reply(await createWritingDocument(store,body.mode,body.period,body.content,body.title,body.generated));}
    if(body.action === "updateDocument") return reply(await updateWritingDocument(store,body.rel,body.etag,body.content));
    if (body.action === "saveLedger") return reply({ rel: await saveLedger(store, body.ledger) });
    if (body.action === "saveDraft") return reply({ rel: await saveDraft(store, body.ledger, body.mode, body.content) });
    // Unlike ordinary UI test echoes, mock is never represented as a reviewed draft.
    if (process.env.AGENT_BACKEND !== "desktop-sdk" || !getAiEnabled(appDbPath()))
      return reply({ error: "请先在设置中启用并配置桌面 AI；未接入受控模型，不生成模拟成果" }, 403);
    const execute = async (signal: AbortSignal, progress?: (p:SkillProgress)=>void, preview?: (p:WritingPreview)=>void) => {
      const call: ModelCall = async (prompt, turnSignal) => {
        let raw = "";
        for await (const delta of getGateway().chat(freshSession(), prompt, "work", turnSignal)) {
          turnSignal?.throwIfAborted();
          raw += delta;
          if (raw.length > 140_000) throw new Error("AI 输出过长");
        }
        return raw;
      };
      // The outer lease prevents vault changes across collection, generation and review.
      return withAiBusinessExecution(async () => {
        if (store.rootPath !== new VaultStore(vaultPath()).rootPath) throw new Error("数据目录已切换，请重新载入");
        if(body.action === "auto") {
          const {action:_,resumeJob,rewrite,...scope}=body;
          return runWritingSkill({db:appDbPath(),store,scope,resumeJob,rewrite,gateway:getGateway(),signal,onProgress:progress,onPreview:preview});
        }
        if (body.action === "extract") {
          const sources = await selectEvidence(store, body.period, body.ids, body.manual);
          return { ledger: await extractLedger(call, body.period, sources, signal) };
        }
        if (body.action !== "generate") throw new Error("不支持的操作");
        const styles = await loadStyles(store, body.styleRefs);
        return generateDraft(call, { ...body, styles, writingPrompt:(await readWritingPrompt(store,body.mode)).content }, signal);
      });
    };
    const abort = new AbortController();
    const signal = AbortSignal.any([request.signal, abort.signal, AbortSignal.timeout(body.action === "auto" ? 360_000 : 300_000)]);
    if (!request.headers.get("accept")?.includes("text/event-stream")) return reply(await execute(signal));
    const encoder = new TextEncoder();
    let closed = false;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        const send = (value: string) => { if (!closed) controller.enqueue(encoder.encode(value)); };
        send(": started\n\n");
        const heartbeat = setInterval(() => send(": keep-alive\n\n"), 10_000);
        void (async () => {
          try { const result=await execute(signal,progress=>send(encodeStreamEvent({type:"progress",progress})),preview=>send(encodeStreamEvent({type:"text_replace",text:preview.content,verified:false,stage:preview.stage})));send(encodeStreamEvent({type:"terminal",status:"success",result})); }
          catch (e) { send(encodeStreamEvent({type:"terminal",status:signal.aborted?"cancelled":"error",error:e instanceof Error?e.message:"AI 操作失败"})); }
          finally {
            clearInterval(heartbeat);
            if (!closed) { closed = true; controller.close(); }
          }
        })();
      },
      cancel() { closed = true; abort.abort(); },
    });
    return new Response(stream, { headers: {
      "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-store, no-transform", "X-Accel-Buffering": "no",
    } });
  } catch (error) { return errorReply(error, 422); }
}
