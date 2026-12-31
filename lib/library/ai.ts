import { collectStructured, type StructuredOptions } from "@/lib/agent/structured-consumer";
import { getGateway, type AgentGateway } from "@/lib/agent/gateway";
import { loadPromptTemplate, renderPrompt } from "@/lib/agent/prompts";
import type { VaultStore } from "@/lib/vault/store";

/**
 * AI 补全书籍元数据(spec §4.5):输入标题 → AI 自动填作者/年份/封面,
 * 无需手动找图。封面取 AI 给出的 URL;AI 不知道时缺省,海报墙退回占位图。
 */

export interface BookMeta {
  author?: string;
  year?: number;
  cover?: string;
}

/** 从 AI 回复中宽容解析元数据 JSON 对象;失败返回 {}。 */
export function parseBookMeta(raw: string): BookMeta {
  const m = /\{[\s\S]*\}/.exec(raw);
  if (m === null) return {};
  let obj: unknown;
  try {
    obj = JSON.parse(m[0]);
  } catch {
    return {};
  }
  if (typeof obj !== "object" || obj === null) return {};
  const { author, year, cover } = obj as Record<string, unknown>;
  return {
    ...(typeof author === "string" && author.trim() !== ""
      ? { author: author.trim() }
      : {}),
    ...(typeof year === "number" && Number.isInteger(year) && year > 0
      ? { year }
      : {}),
    ...(typeof cover === "string" && /^https?:\/\//.test(cover)
      ? { cover: cover.trim() }
      : {}),
  };
}

/** 输入书名,AI 补全作者/年份/封面;AI 后端故障时返回 {}(不阻塞建书)。 */
export async function completeBookMeta(
  title: string,
  store: VaultStore,
  gateway: AgentGateway = getGateway(),
  options: StructuredOptions = {}
): Promise<BookMeta> {
  let raw = "";
  try {
    const template = await loadPromptTemplate(store, "library-complete");
    raw = await collectStructured(gateway, `book-meta:${title}`, renderPrompt(template, { title }), undefined, options, 50_000);
  } catch {
    options.signal?.throwIfAborted();
    return {};
  }
  return parseBookMeta(raw);
}
