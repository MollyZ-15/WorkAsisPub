import { fromMarkdown } from "mdast-util-from-markdown";
import { VaultStore } from "@/lib/vault/store";

export const DIARY_TEMPLATE_REL = "Templates/日记模板.md";
const rel = DIARY_TEMPLATE_REL;
export const DIARY_TEMPLATE_SEED = "### 高光时刻\n\n\n### 感恩小事\n\n\n### 随口说说\n\n";

export function validateDiaryTemplate(content: unknown): asserts content is string {
  if (typeof content !== "string" || !content.trim()) throw new Error("模板内容不能为空");
  if (/<!--\s*workasis:/i.test(content) || fromMarkdown(content.trim()).children.some(node => node.type === "heading" && node.depth <= 2)) {
    throw new Error("日记模板请使用三级及以下标题（###），不能包含一级、二级标题或应用区块标记");
  }
}

export async function readDiaryTemplate(store: VaultStore, options: { createIfMissing?: boolean } = {}): Promise<string> {
  if (options.createIfMissing !== false) await store.createIfMissing(rel, DIARY_TEMPLATE_SEED);
  const content = (await store.readTextIfExists(rel)) ?? DIARY_TEMPLATE_SEED;
  validateDiaryTemplate(content);
  return content;
}

export async function writeDiaryTemplate(store: VaultStore, content: string): Promise<void> {
  validateDiaryTemplate(content);
  await store.updateText(rel, () => content);
}
