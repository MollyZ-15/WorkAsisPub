import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, mkdir, rm, writeFile, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { VaultStore } from "@/lib/vault/store";
import {
  createMusing,
  createMusingDir,
  listMusingDirs,
  listMusings,
  readMusing,
  writeMusing,
} from "@/lib/notes/musings";

let dir: string;
let store: VaultStore;

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "vault-musings-"));
  store = new VaultStore(dir);
});
afterEach(() => rm(dir, { recursive: true, force: true }));

describe("musings 数据层", () => {
  it("createMusing 落盘 Personal/Notes/<目录>/<标题>.md 并返回 rel;同名自动追加序号", async () => {
    const rel1 = await createMusing(store, "理财", "2027年预算");
    expect(rel1).toBe("Personal/Notes/理财/2027年预算.md");
    const rel2 = await createMusing(store, "理财", "2027年预算");
    expect(rel2).toBe("Personal/Notes/理财/2027年预算-2.md");
  });

  it("目录留空时落在 Personal/Notes/ 根下(散记)", async () => {
    const rel = await createMusing(store, "", "随笔");
    expect(rel).toBe("Personal/Notes/随笔.md");
  });

  it("目录支持嵌套,与 Obsidian 目录结构一致", async () => {
    const rel = await createMusing(store, "理财/基金", "主动组合");
    expect(rel).toBe("Personal/Notes/理财/基金/主动组合.md");
  });

  it("拒绝非法标题与主题", async () => {
    await expect(createMusing(store, "", "")).rejects.toThrow();
    await expect(createMusing(store, "", "a/b")).rejects.toThrow();
    await expect(createMusing(store, ".hidden", "x")).rejects.toThrow();
  });

  it("listMusings 按目录(可嵌套)与 mtime 列出,摘录跳过 frontmatter 与标题", async () => {
    await mkdir(path.join(dir, "Personal/Notes/旅行"), { recursive: true });
    await writeFile(
      path.join(dir, "Personal/Notes/旅行/京都四日记.md"),
      "---\ntags: [trip]\n---\n# 京都四日记\n\n第一天去了清水寺。\n",
    );
    await mkdir(path.join(dir, "Personal/Notes/理财/基金"), { recursive: true });
    await writeFile(path.join(dir, "Personal/Notes/理财/基金/主动.md"), "# 主动\n\n每周定投。\n");
    await writeFile(path.join(dir, "Personal/Notes/散记.md"), "一句话。\n");

    const items = await listMusings(store);
    expect(items.map((item) => item.rel).sort()).toEqual([
      "Personal/Notes/散记.md",
      "Personal/Notes/旅行/京都四日记.md",
      "Personal/Notes/理财/基金/主动.md",
    ]);
    const travel = items.find((item) => item.rel === "Personal/Notes/旅行/京都四日记.md")!;
    expect(travel.topic).toBe("旅行");
    expect(travel.title).toBe("京都四日记");
    expect(travel.excerpt).toContain("清水寺");
    expect(travel.excerpt).not.toContain("tags:");
    const fund = items.find((item) => item.rel === "Personal/Notes/理财/基金/主动.md")!;
    expect(fund.topic).toBe("理财/基金");
  });

  it("listMusingDirs 列出全部目录(含空目录与嵌套父级)", async () => {
    await mkdir(path.join(dir, "Personal/Notes/理财/基金"), { recursive: true });
    await mkdir(path.join(dir, "Personal/Notes/旅行"), { recursive: true });
    await writeFile(path.join(dir, "Personal/Notes/散记.md"), "一句话。\n");

    expect((await listMusingDirs(store)).sort()).toEqual(
      ["旅行", "理财", "理财/基金"].sort(),
    );
  });

  it("createMusingDir 建文件夹(含嵌套);非法名字与同名文件被拒绝", async () => {
    await createMusingDir(store, "理财/基金");
    expect((await listMusingDirs(store)).sort()).toEqual(["理财", "理财/基金"].sort());
    // 重复建同名目录静默成功(与 Obsidian 一致)
    await createMusingDir(store, "理财/基金");

    await expect(createMusingDir(store, "")).rejects.toThrow();
    await expect(createMusingDir(store, ".hidden")).rejects.toThrow();
    await writeFile(path.join(dir, "Personal/Notes/散记.md"), "x");
    await expect(createMusingDir(store, "散记.md")).rejects.toThrow();
  });

  it("read/write 只允许 Personal/Notes/ 内的 .md(任意深度)", async () => {
    await mkdir(path.join(dir, "Personal/Notes/理财/基金"), { recursive: true });
    await writeFile(path.join(dir, "Personal/Notes/理财/基金/a.md"), "旧内容");
    await writeMusing(store, "Personal/Notes/理财/基金/a.md", "新内容");
    expect(await readMusing(store, "Personal/Notes/理财/基金/a.md")).toBe("新内容");

    await expect(readMusing(store, "Daily/2026/11/2026-11-11.md")).rejects.toThrow();
    await expect(readMusing(store, "Personal/Notes/../../etc/passwd.md")).rejects.toThrow();
    await expect(readMusing(store, "Notes/理财/a.md")).rejects.toThrow();
    await expect(writeMusing(store, "Personal/Notes/不存在.md", "x")).rejects.toThrow();
  });

  it("符号链接路径被拒绝", async () => {
    await mkdir(path.join(dir, "Personal/Notes"), { recursive: true });
    await writeFile(path.join(dir, "outside.md"), "外部");
    await symlink(path.join(dir, "outside.md"), path.join(dir, "Personal/Notes/link.md"));
    await expect(readMusing(store, "Personal/Notes/link.md")).rejects.toThrow();
  });
});
