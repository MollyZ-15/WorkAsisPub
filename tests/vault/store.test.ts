import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdtemp, rm, writeFile, readFile, mkdir, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { VaultStore, BlockMissingError } from "@/lib/vault/store";

let dir: string;
let store: VaultStore;

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "vault-"));
  await mkdir(path.join(dir, "Daily"), { recursive: true });
  store = new VaultStore(dir);
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(dir, { recursive: true, force: true });
});

describe("VaultStore", () => {
  it("本地镜像支持写入并可读回内容", async () => {
    vi.stubEnv("VAULT_MIRROR_MODE", "1");
    await store.updateText("Daily/local.md", () => "本地记录");
    expect(await store.readTextIfExists("Daily/local.md")).toBe("本地记录");
  });

  it("本地镜像创建缺失文件并保留已有文件", async () => {
    await writeFile(path.join(dir, "tpl.md"), "seed", "utf8");
    vi.stubEnv("VAULT_MIRROR_MODE", "1");
    await expect(store.createIfMissing("tpl.md", "other")).resolves.toBeUndefined();
    expect(await readFile(path.join(dir, "tpl.md"), "utf8")).toBe("seed");
    await store.createIfMissing("missing.md", "x");
    expect(await store.readTextIfExists("missing.md")).toBe("x");
  });

  it("queues deletion with writes and reports missing files", async () => {
    const write = store.updateText("Daily/delete.md", () => "first");
    const remove = store.deleteFile("Daily/delete.md");
    await write;
    expect(await remove).toBe(true);
    expect(await store.deleteFile("Daily/delete.md")).toBe(false);
    const missing = store.updateFrontmatter("Daily/delete.md", (d) => { d.status = "active"; }, { mustExist: true });
    await expect(missing).rejects.toMatchObject({ code: "ENOENT" });
    expect(await store.readBinary("Daily/delete.md")).toBeNull();
    await store.updateText("Daily/delete.md", () => "recreated");
    expect(await store.readFile("Daily/delete.md")).toBe("recreated");
  });

  it("rejects unsafe paths and directories without poisoning the queue", async () => {
    for (const rel of ["../outside.md", "/outside.md", "Daily/../../outside.md", "", ".", "Daily"]) {
      await expect(store.deleteFile(rel)).rejects.toThrow();
    }
    await store.updateText("Daily/keep.md", () => "keep");
    await symlink(path.join(dir, "Daily"), path.join(dir, "alias"));
    await expect(store.deleteFile("alias/keep.md")).rejects.toThrow("symbolic link");
    expect(await store.readFile("Daily/keep.md")).toBe("keep");
    expect(await store.deleteFile("alias")).toBe(true);
    expect(await store.readFile("Daily/keep.md")).toBe("keep");
  });

  it("updateBlock 只改标记区块，保留区块外手写内容", async () => {
    const rel = "Daily/2026/09/2026-09-08.md";
    await writeFile(path.join(dir, rel), "", { encoding: "utf8" }).catch(
      () => {}
    );
    await store.updateBlock(rel, "plans", () => "- [ ] 新任务\n");
    // 模拟 Obsidian 手改：在区块外写内容
    const p = path.join(dir, rel);
    const cur = await readFile(p, "utf8");
    await writeFile(p, cur + "\n## 生活小记\n手写的一行\n");
    // 应用再次写入区块
    await store.updateBlock(rel, "plans", (c) => c + "- [x] 又一条\n");
    const final = await readFile(p, "utf8");
    expect(final).toContain("手写的一行"); // 手写内容不丢
    expect(final).toContain("- [x] 又一条"); // 区块内容更新
  });

  it("updateFrontmatter 合并 patch 且不动正文", async () => {
    const rel = "Daily/x.md";
    await store.updateFrontmatter(rel, (d) => {
      d.habits = { 运动: true };
    });
    await store.updateFrontmatter(rel, (d) => {
      (d.habits as Record<string, unknown>).阅读 = true;
    });
    const raw = await store.readFile(rel);
    expect(raw).toContain("运动: true");
    expect(raw).toContain("阅读: true");
  });

  it("区块标记缺失时抛 BlockMissingError 且不写文件", async () => {
    const rel = "Daily/bad.md";
    await writeFile(path.join(dir, rel), "# 无标记文件\n");
    await expect(store.updateBlock(rel, "plans", () => "x")).rejects.toThrow(
      BlockMissingError
    );
    expect(await readFile(path.join(dir, rel), "utf8")).toBe("# 无标记文件\n");
  });

  it("并发写入串行执行不丢数据", async () => {
    const rel = "Daily/concurrent.md";
    await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        store.updateBlock(rel, "log", (c) => c + `line${i}\n`)
      )
    );
    const raw = await store.readFile(rel);
    for (let i = 0; i < 20; i++) expect(raw).toContain(`line${i}`);
  });
});
