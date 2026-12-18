import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { VaultStore } from "@/lib/vault/store";
import { readTemplate, templateRel } from "@/lib/review/template";
import { readDiaryTemplate } from "@/lib/diary/template";
import { renderTemplate } from "@/lib/review/generate";
import type { ReviewData } from "@/lib/review/data";

vi.mock("@/lib/agent/gateway", () => ({
  getGateway: () => ({ async *chat(_id: string, prompt: string) {
    yield prompt.split("\n")[0] + " (analysis)";
  } }),
}));
let root: string;
let store: VaultStore;
beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "template-source-"));
  store = new VaultStore(root);
});
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

it.each(["", " \n"])("never seeds over an existing blank file: %j", async (text) => {
  await store.updateText("Templates/custom.md", () => text);
  await store.createIfMissing("Templates/custom.md", "seed");
  expect(await store.readFile("Templates/custom.md")).toBe(text);
});

it.each(["week", "month", "year"] as const)("uses the vault %s template, including blank edits", async (kind) => {
  expect(await readTemplate(store, kind, "2026")).toContain("{{ai:");
  for (const text of ["# User template\n", "", " \n"]) {
    await store.updateText(templateRel(kind), () => text);
    expect(await readTemplate(store, kind, "2026")).toBe(text);
    expect(await store.readFile(templateRel(kind))).toBe(text);
  }
});

it("reports an invalid blank diary template without replacing the user's file", async () => {
  await readDiaryTemplate(store);
  await store.updateText("Templates/日记模板.md", () => "");
  await expect(readDiaryTemplate(store)).rejects.toThrow("模板内容不能为空");
  expect(await store.readFile("Templates/日记模板.md")).toBe("");
});

it.each(["week", "month", "year"] as const)("renders current category names in %s AI instructions without changing the template", async (kind) => {
  const template = await readTemplate(store, kind, "2026");
  const data: ReviewData = {
    id: "2026", kind, from: "2026-01-01", to: "2026-12-31",
    goals: [], habits: [], quantities: [], notes: [],
    plans: { done: 0, total: 0 },
  };
  for (const category of ["Savings", "Freedom"]) {
    data.goals = [{ title: "Reserve", category, progress: 20 }];
    const output = await renderTemplate(store, template, "2026", data);
    expect(output).toContain(`当前目标分类（${category}）`);
    expect(output).not.toContain("攒钱大法");
    expect(output).not.toContain("{{goal_categories}}");
  }
  expect(await store.readFile(templateRel(kind))).toBe(template);
});
