import { createHash } from "node:crypto";
import { loadPromptTemplate, promptRel } from "@/lib/agent/prompts";
import { initializeWritingPrompt } from "@/lib/settings/template-library";
import { DEFAULT_PROMPTS } from "@/lib/agent/prompts-defaults";
import type { VaultStore } from "@/lib/vault/store";
import type { WritingMode } from "./schema";
import { assertScopedPath } from "./scope";
export const writingPromptName=(mode:WritingMode)=>mode==="award"?"work-award-writing" as const:"work-performance-review" as const;
export const defaultWritingPrompt=(mode:WritingMode)=>DEFAULT_PROMPTS[writingPromptName(mode)];
const hash=(s:string)=>createHash("sha256").update(s).digest("hex");
export async function readWritingPrompt(store:VaultStore,mode:WritingMode){
 const name=writingPromptName(mode), rel=promptRel(name);
 await assertScopedPath(store,rel);
 await initializeWritingPrompt(store.rootPath,name);
 const content=await loadPromptTemplate(store,name);
 return {rel,content,etag:hash(content)};
}
export async function writeWritingPrompt(store:VaultStore,mode:WritingMode,etag:string,content:string){
 const rel=promptRel(writingPromptName(mode));await assertScopedPath(store,rel);
 const old=await store.readTextIfExists(rel);
 if(old===null||hash(old)!==etag)throw new Error("模板已变化，请重新打开后再修改");
 await store.updateTextAsync(rel,async(raw,exists)=>{await assertScopedPath(store,rel);if(!exists||raw!==old)throw new Error("模板已变化");return content;},{checked:true,expectedText:old,backup:true});
 return readWritingPrompt(store,mode);
}
