import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

let root: string;
beforeEach(async () => { root = await mkdtemp(path.join(tmpdir(), "diary-template-")); vi.stubEnv("VAULT_PATH", root); });
afterEach(async () => { vi.unstubAllEnvs(); await rm(root, { recursive: true, force: true }); });
async function api() { return import("@/app/api/diary/template/route"); }
const request = (content: unknown) => new Request("http://test/api/diary/template", { method: "PUT", body: JSON.stringify({ content }) });
it("creates the default template file on first read", async () => {
  const { GET } = await api();
  expect(await (await GET()).json()).toEqual({ content: "### 高光时刻\n\n\n### 感恩小事\n\n\n### 随口说说\n\n" });
  expect(await readFile(path.join(root, "Templates/日记模板.md"), "utf8")).toBe("### 高光时刻\n\n\n### 感恩小事\n\n\n### 随口说说\n\n");
});
it("uses direct file edits without overwriting them on repeated reads", async () => {
  const { GET } = await api();
  await GET();
  const file = path.join(root, "Templates/日记模板.md");
  await writeFile(file, "### Edited in Templates\n");
  for (let i = 0; i < 2; i++) {
    expect(await (await GET()).json()).toEqual({ content: "### Edited in Templates\n" });
  }
  expect(await readFile(file, "utf8")).toBe("### Edited in Templates\n");
});
it("persists a custom template across fresh reads", async () => {
  const { GET, PUT } = await api();
  expect((await PUT(request("### Custom\n\n#### Detail\n"))).status).toBe(200);
  expect(await (await GET()).json()).toEqual({ content: "### Custom\n\n#### Detail\n" });
  expect(await readdir(root)).toEqual(["Templates"]);
  expect(await readFile(path.join(root, "Templates/日记模板.md"), "utf8")).toBe("### Custom\n\n#### Detail\n");
});
it.each(["# Bad", "## Bad", "Bad\n===", "Bad\n---", "<!-- workasis:notes:start -->", "", null])("rejects unsafe template %s without writing", async (content) => {
  const { PUT } = await api();
  const response = await PUT(request(content));
  expect(response.status).toBe(400);
  expect((await response.json()).error).toBeTruthy();
  expect(await readdir(root)).toEqual([]);
});
