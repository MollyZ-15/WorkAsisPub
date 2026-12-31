import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mkdtemp, mkdir, readFile, rm, writeFile, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { GET, PUT } from "@/app/api/settings/templates/route";
import { initializeCurrentVaultAi } from "@/lib/vault/ai-startup";
import { readWritingPrompt } from "@/lib/performance/prompts";
import { VaultStore } from "@/lib/vault/store";
import { TEMPLATE_LIBRARY, initializeTemplateLibrary } from "@/lib/settings/template-library";
import { getAiEnabled } from "@/lib/settings/ai";

let root: string;
let vault: string;
let db: string;
beforeEach(async()=>{
  root=await mkdtemp(path.join(tmpdir(),"template-library-"));
  vault=path.join(root,"vault");
  db=path.join(root,"app.db");
  vi.stubEnv("APP_DB_PATH",db);
  vi.stubEnv("VAULT_PATH",vault);
  await initializeCurrentVaultAi();
});
afterEach(async()=>{vi.unstubAllEnvs();await rm(root,{recursive:true,force:true});});
const put=(body:Record<string,unknown>)=>PUT(new Request("https://workasis.invalid/api/settings/templates",{method:"PUT",body:JSON.stringify(body)}));
async function get() {
  const response=await GET();
  expect(response.status).toBe(200);
  return response.json();
}
it("lists 20 immediately available prompts/templates without enabling AI",async()=>{
  const {items}=await get();
  expect(items).toHaveLength(20);
  expect(items.every((i:{exists:boolean})=>i.exists)).toBe(true);
  expect(getAiEnabled(db)).toBe(false);
  for(const item of TEMPLATE_LIBRARY) expect(await readFile(path.join(vault,item.rel),"utf8")).toBe(item.defaultText);
});
it("saves a selected template, reloads, requires reset confirmation, and backs up the previous text",async()=>{
  let {items,generation}=await get();
  let item=items.find((i:{id:string})=>i.id==="system-encouragement");
  const old=item.content;
  expect((await put({id:item.id,generation,action:"save",content:"我的今日鼓励 {{today}}",expected:old})).status).toBe(200);
  ({items,generation}=await get());
  item=items.find((i:{id:string})=>i.id==="system-encouragement");
  expect(item.content).toBe("我的今日鼓励 {{today}}");
  expect((await put({id:item.id,generation,action:"reset",expected:item.content})).status).toBe(400);
  expect((await put({id:item.id,generation,action:"reset",expected:item.content,confirmed:true})).status).toBe(200);
  expect(await readFile(path.join(vault,item.rel),"utf8")).toBe(old);
  const backups=await readdir(path.join(vault,".workasis-backups"));
  expect(await Promise.all(backups.map(f=>readFile(path.join(vault,".workasis-backups",f),"utf8")))).toContain("我的今日鼓励 {{today}}");
});
it("detects external edits and a stale vault generation; rejects unknown path and invalid diary content",async()=>{
  const {items,generation}=await get();
  const item=items.find((i:{id:string})=>i.id==="journal-diary");
  expect((await put({id:"../secret",generation,action:"save",content:"x",expected:null})).status).toBe(400);
  expect((await put({id:item.id,generation,action:"save",content:"# invalid",expected:item.content})).status).toBe(400);
  await writeFile(path.join(vault,item.rel),"### 已手动修改\n");
  expect((await put({id:item.id,generation,action:"save",content:"### 新",expected:item.content})).status).toBe(409);
  expect(await readFile(path.join(vault,item.rel),"utf8")).toBe("### 已手动修改\n");
  const next=path.join(root,"next");
  await mkdir(next);vi.stubEnv("VAULT_PATH",next);
  await initializeCurrentVaultAi();
  expect((await put({id:item.id,generation,action:"save",content:"### 新",expected:item.content})).status).toBe(409);
  expect(await readFile(path.join(next,item.rel),"utf8")).toBe(item.content);
});

it("upgrades customized legacy writing prompts only if canonical is missing; both files and canonical editor stay consistent",async()=>{
  const legacy=path.join(root,"legacy-vault");const dir=path.join(legacy,"workasis/prompts");
  await mkdir(dir,{recursive:true});
  const legacyPerf="# 我的旧绩效模板\nCUSTOM_LEGACY_MARKER";
  const legacyAward="# 我的旧报奖模板";
  const canonicalAward="# 已显式配置的新报奖模板";
  await writeFile(path.join(dir,"performance-self-review.md"),legacyPerf);
  await writeFile(path.join(dir,"award-writing.md"),legacyAward);
  await writeFile(path.join(dir,"work-award-writing.md"),canonicalAward);
  await initializeTemplateLibrary(legacy);
  const store=new VaultStore(legacy);
  expect((await readWritingPrompt(store,"performance")).content).toBe(legacyPerf);
  expect((await readWritingPrompt(store,"award")).content).toBe(canonicalAward);
  expect(await readFile(path.join(dir,"performance-self-review.md"),"utf8")).toBe(legacyPerf);
  expect(await readFile(path.join(dir,"award-writing.md"),"utf8")).toBe(legacyAward);
  await writeFile(path.join(dir,"performance-self-review.md"),"后续手工模板修改");
  await initializeTemplateLibrary(legacy);
  expect((await readWritingPrompt(store,"performance")).content).toBe(legacyPerf);
});
it("untouched old manual default does not replace new AI-writing prompt",async()=>{
  const legacy=path.join(root,"old-default-vault");const dir=path.join(legacy,"workasis/prompts");
  await mkdir(dir,{recursive:true});
  const old=TEMPLATE_LIBRARY.find(t=>t.id==="manual-performance")!;
  const canonical=TEMPLATE_LIBRARY.find(t=>t.id==="system-work-performance-review")!;
  await writeFile(path.join(legacy,old.rel),old.defaultText.replace(/\n/g,"\r\n"));
  await initializeTemplateLibrary(legacy);
  expect((await readWritingPrompt(new VaultStore(legacy),"performance")).content).toBe(canonical.defaultText);
});
