import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "@/app/api/work/learning/image/route";

let base: string;
let root: string;
let png: Buffer;
beforeEach(async () => {
  base = await mkdtemp(path.join(os.tmpdir(), "knowledge-image-"));
  root = path.join(base, "vault");
  await mkdir(root);
  vi.stubEnv("VAULT_PATH", root);
  png = await sharp({ create: { width: 2, height: 2, channels: 3, background: "#ffffff" } }).png().toBuffer();
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(base, { recursive: true, force: true });
});
const get = (params: Record<string, string>) =>
  GET(new Request(`http://localhost/api/work/learning/image?${new URLSearchParams(params)}`));
async function put(rel: string, bytes: Buffer) {
  await mkdir(path.dirname(path.join(root, rel)), { recursive: true });
  await writeFile(path.join(root, rel), bytes);
}

describe("知识库图片路由", () => {
  it("显示 Ignis 粘贴在 vault 根目录的附件", async () => {
    await put("Pasted image 20261030161650.png", png);
    const response = await get({ path: "Pasted image 20261030161650.png" });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/png");
    expect(Buffer.from(await response.arrayBuffer())).toEqual(png);
  });

  it("按文件名在整库找回子目录里的图片（Obsidian 的 ![[名字.png]] 写法）", async () => {
    await put("Work/raw/01-我的项目/AI辅助研发/DemoProject/截图.png", png);
    const response = await get({ path: "截图.png" });
    expect(response.status).toBe(200);
    expect(Buffer.from(await response.arrayBuffer())).toEqual(png);
  });

  it("按笔记所在目录解析相对路径", async () => {
    const note = "Work/raw/03-资料/文章.md";
    await put("Work/raw/03-资料/media/a.png", png);
    const response = await get({ path: "media/a.png", rel: note });
    expect(response.status).toBe(200);
  });

  it("拒绝越界路径和不可识别的图片类型", async () => {
    await put("../outside.png", png);
    expect((await get({ path: "../outside.png" })).status).toBe(403);
    await put("Work/raw/assets/notes.txt", Buffer.from("不是图片"));
    expect((await get({ path: "Work/raw/assets/notes.txt" })).status).toBe(415);
    expect((await get({ path: "Work/raw/assets/缺失.png" })).status).toBe(404);
  });
});
