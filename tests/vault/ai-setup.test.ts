import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { link, mkdtemp, mkdir, readFile, readdir, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { reconcileVaultAi, vaultAiFiles, LEGACY_VAULT_AGENTS } from "@/lib/vault/ai-setup";
import { TEMPLATE_LIBRARY } from "@/lib/settings/template-library";

let root: string;
beforeEach(async () => { root = await mkdtemp(path.join(tmpdir(), "vault-ai-")); });
afterEach(async () => { vi.unstubAllEnvs(); await rm(root, { recursive: true, force: true }); });

it("seeds Chinese rules and all local templates with no invocation; skips identical content", async () => {
  expect((await reconcileVaultAi(root)).ready).toBe(true);
  expect(await readFile(path.join(root, "AGENTS.md"), "utf8")).toContain("WorkAsis 数据仓库规则");
  expect(TEMPLATE_LIBRARY.filter(i=>i.category==="system")).toHaveLength(11);
  expect(TEMPLATE_LIBRARY.filter(i=>i.category==="journal")).toHaveLength(7);
  expect(TEMPLATE_LIBRARY.filter(i=>i.category==="manual")).toHaveLength(2);
  for(const item of TEMPLATE_LIBRARY) expect(await readFile(path.join(root,item.rel),"utf8")).toBe(item.defaultText);
  expect(await readdir(path.join(root, ".workasis"))).toEqual(["ai-setup.json", "data-guide.md"]);
  const before = await stat(path.join(root, "AGENTS.md"));
  expect((await reconcileVaultAi(root)).ready).toBe(true);
  expect((await stat(path.join(root, "AGENTS.md"))).mtimeMs).toBe(before.mtimeMs);
  expect(await readFile(path.join(root, "CLAUDE.md"), "utf8")).toBe("@AGENTS.md\n");
  const metadata = await readFile(path.join(root, ".workasis/ai-setup.json"), "utf8");
  expect(metadata).not.toContain(root);
  expect(JSON.parse(metadata).templateVersion).toBeGreaterThan(0);
});

it("preserves custom rule files, repairs missing files and preserves unrelated files", async () => {
  await reconcileVaultAi(root);
  await writeFile(path.join(root, "AGENTS.md"), "custom");
  await writeFile(path.join(root, ".workasis/ai-setup.json"), '{"templateVersion":0}');
  await writeFile(path.join(root, "keep.md"), "private");
  await rm(path.join(root, "CLAUDE.md"));
  await reconcileVaultAi(root);
  expect(await readFile(path.join(root,"AGENTS.md"),"utf8")).toBe("custom");
  expect(await readFile(path.join(root,".workasis/ai-setup.json"),"utf8")).toBe('{"templateVersion":0}');
  expect(await readFile(path.join(root,"CLAUDE.md"),"utf8")).toBe(vaultAiFiles["CLAUDE.md"]);
  expect(await readFile(path.join(root, "keep.md"), "utf8")).toBe("private");
});

it("returns a specific error without following managed symlinks", async () => {
  await writeFile(path.join(root, "outside.md"), "untouched");
  await symlink(path.join(root, "outside.md"), path.join(root, "AGENTS.md"));
  const result = await reconcileVaultAi(root);
  expect(result.ready).toBe(false);
  expect(result.error).toContain("AGENTS.md");
  expect(await readFile(path.join(root, "outside.md"), "utf8")).toBe("untouched");
});

it("does not overwrite another file through a managed hard link", async () => {
  await writeFile(path.join(root, "private.md"), "private");
  await link(path.join(root, "private.md"), path.join(root, "AGENTS.md"));
  expect((await reconcileVaultAi(root)).ready).toBe(false);
  expect(await readFile(path.join(root, "private.md"), "utf8")).toBe("private");
});

it("refuses a symlinked metadata directory and reports a non-file collision", async () => {
  await mkdir(path.join(root, "elsewhere"));
  await symlink(path.join(root, "elsewhere"), path.join(root, ".workasis"));
  expect((await reconcileVaultAi(root)).ready).toBe(false);
  expect(await readdir(path.join(root, "elsewhere"))).toEqual([]);
  await rm(path.join(root, ".workasis"));
  await mkdir(path.join(root, "AGENTS.md"));
  expect((await reconcileVaultAi(root)).error).toContain("AGENTS.md");
});

it("本地镜像自动创建并修复托管 AI 文件", async () => {
  vi.stubEnv("VAULT_MIRROR_MODE", "1");
  expect((await reconcileVaultAi(root)).ready).toBe(true);
  await writeFile(path.join(root, "AGENTS.md"), "old version");
  await rm(path.join(root, "CLAUDE.md"));
  expect((await reconcileVaultAi(root)).ready).toBe(true);
  expect(await readFile(path.join(root,"AGENTS.md"),"utf8")).toBe("old version");
  expect(await readFile(path.join(root,"CLAUDE.md"),"utf8")).toBe(vaultAiFiles["CLAUDE.md"]);
});


it("only migrates exact released old default with a backup; custom templates including empty remain untouched", async () => {
  await reconcileVaultAi(root);
  await writeFile(path.join(root,"AGENTS.md"),LEGACY_VAULT_AGENTS);
  const first = TEMPLATE_LIBRARY[0];
  const second = TEMPLATE_LIBRARY[1];
  await writeFile(path.join(root,first.rel),"用户修改");
  await writeFile(path.join(root,second.rel),"");
  await writeFile(path.join(root,"CLAUDE.md"),"custom helper");
  expect((await reconcileVaultAi(root)).ready).toBe(true);
  expect(await readFile(path.join(root,"AGENTS.md"),"utf8")).toBe(vaultAiFiles["AGENTS.md"]);
  expect(await readFile(path.join(root,".workasis/AGENTS.v3.bak"),"utf8")).toBe(LEGACY_VAULT_AGENTS);
  expect(await readFile(path.join(root,first.rel),"utf8")).toBe("用户修改");
  expect(await readFile(path.join(root,second.rel),"utf8")).toBe("");
  expect(await readFile(path.join(root,"CLAUDE.md"),"utf8")).toBe("custom helper");
});

it("does not seed through a junction/symlinked template directory", async () => {
  await mkdir(path.join(root,"elsewhere"));
  await symlink(path.join(root,"elsewhere"),path.join(root,"Templates"));
  const result = await reconcileVaultAi(root);
  expect(result.ready).toBe(false);
  expect(await readdir(path.join(root,"elsewhere"))).toEqual([]);
});
