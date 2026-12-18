import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { link, mkdtemp, mkdir, readFile, readdir, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { reconcileVaultAi, vaultAiFiles } from "@/lib/vault/ai-setup";

let root: string;
beforeEach(async () => { root = await mkdtemp(path.join(tmpdir(), "vault-ai-")); });
afterEach(async () => { vi.unstubAllEnvs(); await rm(root, { recursive: true, force: true }); });

it("writes exactly four managed files and skips identical content", async () => {
  expect((await reconcileVaultAi(root)).ready).toBe(true);
  expect(await readdir(root)).toEqual([".workasis", "AGENTS.md", "CLAUDE.md"]);
  expect(await readdir(path.join(root, ".workasis"))).toEqual(["ai-setup.json", "data-guide.md"]);
  const before = await stat(path.join(root, "AGENTS.md"));
  expect((await reconcileVaultAi(root)).ready).toBe(true);
  expect((await stat(path.join(root, "AGENTS.md"))).mtimeMs).toBe(before.mtimeMs);
  expect(await readFile(path.join(root, "CLAUDE.md"), "utf8")).toBe("@AGENTS.md\n");
  const metadata = await readFile(path.join(root, ".workasis/ai-setup.json"), "utf8");
  expect(metadata).not.toContain(root);
  expect(JSON.parse(metadata).templateVersion).toBeGreaterThan(0);
});

it("overwrites custom/old files, repairs missing files and preserves unrelated files", async () => {
  await reconcileVaultAi(root);
  await writeFile(path.join(root, "AGENTS.md"), "custom");
  await writeFile(path.join(root, ".workasis/ai-setup.json"), '{"templateVersion":0}');
  await writeFile(path.join(root, "keep.md"), "private");
  await rm(path.join(root, "CLAUDE.md"));
  await reconcileVaultAi(root);
  for (const [rel, text] of Object.entries(vaultAiFiles)) expect(await readFile(path.join(root, rel), "utf8")).toBe(text);
  expect(await readFile(path.join(root, "keep.md"), "utf8")).toBe("private");
  expect(await readdir(root)).toHaveLength(4);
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
  for (const [rel, text] of Object.entries(vaultAiFiles)) {
    expect(await readFile(path.join(root, rel), "utf8")).toBe(text);
  }
});
