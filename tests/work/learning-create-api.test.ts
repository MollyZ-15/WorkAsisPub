import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { GET, POST } from "@/app/api/work/learning/route";
const roots: string[] = [];
afterEach(async () => { vi.unstubAllEnvs(); await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true }))); });
async function setup() {
  const root = await mkdtemp(path.join(os.tmpdir(), "learning-create-")); roots.push(root);
  vi.stubEnv("VAULT_PATH", root); vi.stubEnv("APP_DB_PATH", path.join(root, "app.db"));
}
const post = (body: object) => POST(new Request("http://localhost/api/work/learning", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));
it("新建空文件夹后目录接口仍能返回它", async () => {
  await setup();
  const result = await post({ action: "create-folder", rel: "Work/wiki/测试目录" });
  expect(result.status).toBe(200);
  const catalog = await (await GET(new Request("http://localhost/api/work/learning"))).json();
  expect(catalog.treeDirectories).toContain("Work/wiki/测试目录");
});
it("就地新建空白文档可读取，同名创建失败且原文保留", async () => {
  await setup();
  const body = { action: "create-note", rel: "Work/wiki/测试文档.md" };
  const first = await post(body);
  expect(first.status).toBe(200);
  expect((await first.json()).rel).toBe(body.rel);
  const read = await GET(new Request(`http://localhost/api/work/learning?rel=${encodeURIComponent(body.rel)}`));
  const original = await read.json();
  expect(original.title).toBe("测试文档");
  expect((await post(body)).status).toBe(400);
  const again = await GET(new Request(`http://localhost/api/work/learning?rel=${encodeURIComponent(body.rel)}`));
  expect((await again.json()).content).toBe(original.content);
});
it("拒绝越界路径、隐藏目录和重复文件夹", async () => {
  await setup();
  for (const rel of ["Work/wiki/../逃逸", "Work/wiki/.hidden", "Personal/Notes/越界"]) {
    expect((await post({ action: "create-folder", rel })).status).toBe(400);
  }
  expect((await post({ action: "create-folder", rel: "Work/wiki/同名" })).status).toBe(200);
  expect((await post({ action: "create-folder", rel: "Work/wiki/同名" })).status).toBe(400);
});
