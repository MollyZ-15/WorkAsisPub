import { mkdtemp, mkdir, writeFile, link, symlink, rm } from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import { expect, it } from "vitest";
import { VaultStore } from "@/lib/vault/store";
import { assertScopedPath, portablePathSegment } from "@/lib/performance/scope";
import { createWritingDocument, documentMode, readWritingDocument } from "@/lib/performance/history";

it("rejects Windows-incompatible path components and NTFS alternate-stream shapes", async()=>{
  for(const segment of ["..","A:secret","COM1.md","a?b.md","a.","a ","a\\b","AUX"]) expect(portablePathSegment(segment)).toBe(false);
  expect(portablePathSegment("合成绩效 2026.md")).toBe(true);
  expect(documentMode("Work/绩效/a.md:hidden.md")).toBe(null);
  const root=await mkdtemp(path.join(tmpdir(),"desktop-writing-path-"));
  try{
    const doc=await createWritingDocument(new VaultStore(root),"performance",{from:"2026-01-01",to:"2026-12-31"},"合成手写正文","第一季度:测试*?",false);
    expect(doc.rel).not.toMatch(/[:*?"<>|]/);
    expect((await readWritingDocument(new VaultStore(root),doc.rel)).content).toContain("合成手写正文");
  }finally{await rm(root,{recursive:true,force:true});}
});

it("scope rejects symlinks, directory junctions and hard links without reading outside data",async()=>{
  const root=await mkdtemp(path.join(tmpdir(),"desktop-writing-scope-"));
  try{
    const vault=path.join(root,"vault"),beyond=path.join(root,"other");
    await mkdir(path.join(vault,"Work","绩效"),{recursive:true});await mkdir(beyond);
    const outside=path.join(beyond,"decoy.md");await writeFile(outside,"synthetic unrelated file");
    const store=new VaultStore(vault);
    await link(outside,path.join(vault,"Work","绩效","hard.md"));
    await expect(assertScopedPath(store,"Work/绩效/hard.md")).rejects.toThrow(/硬链接/);
    if(process.platform!=="win32"){
      await symlink(outside,path.join(vault,"Work","绩效","symbol.md"));
      await expect(assertScopedPath(store,"Work/绩效/symbol.md")).rejects.toThrow(/符号链接/);
    }
    await symlink(beyond,path.join(vault,"Work","绩效","folder"),"junction");
    await expect(assertScopedPath(store,"Work/绩效/folder/decoy.md")).rejects.toThrow(/符号链接/);
  }finally{await rm(root,{recursive:true,force:true});}
});
