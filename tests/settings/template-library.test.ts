import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mkdtemp, mkdir, readFile, rm, writeFile, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { GET, PUT } from "@/app/api/settings/templates/route";
import { initializeCurrentVaultAi } from "@/lib/vault/ai-startup";
import { TEMPLATE_LIBRARY } from "@/lib/settings/template-library";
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
it("lists 18 immediately available prompts/templates without enabling AI",async()=>{
  const {items}=await get();
  expect(items).toHaveLength(18);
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
