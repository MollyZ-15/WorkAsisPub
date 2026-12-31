import { collectStructured, type StructuredOptions } from "@/lib/agent/structured-consumer";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { VaultStore } from "@/lib/vault/store";
import { parseFrontmatter, serializeFrontmatter } from "@/lib/vault/frontmatter";
import { getGateway, type AgentGateway } from "@/lib/agent/gateway";
import { loadPromptTemplate, renderPrompt } from "@/lib/agent/prompts";
import { safePath, snapshot, writablePage, refreshIndex, appendLog, hash, RAW, WIKI, listLearning } from "./files";
import { metadataList, sourceIdentity, sourceReceipt } from "./identity";
import { parseKnowledgeMarkdown, preserveEvidence, resolveWikiLink, wikiLinks } from "./markdown";

const output = z.object({
  summary: z.string().min(1).max(20_000),
  primary: z.string().min(1),
  pages: z.array(z.object({ rel: z.string(), title: z.string().min(1).max(200), content: z.string().min(1).max(60_000) })).min(1).max(20),
});
const queues = new Map<string, Promise<unknown>>();
function serial<T>(store: VaultStore, job: () => Promise<T>): Promise<T> {
  const next = (queues.get(store.rootPath) ?? Promise.resolve()).then(job);
  const settled = next.catch(() => {});
  queues.set(store.rootPath, settled);
  void settled.then(() => { if (queues.get(store.rootPath) === settled) queues.delete(store.rootPath); });
  return next;
}

export async function ask(prompt: string, gateway?: AgentGateway, options: StructuredOptions = {}) {
  if (!gateway && (process.env.AGENT_BACKEND ?? "mock") === "mock") throw new Error("尚未接入真实 AI；资料已保存，接入 AI 后可重试");
  if (!gateway && process.env.AGENT_BACKEND !== "desktop-sdk") {
    const { ensureAIRuntime } = await import("@/lib/agent/ai-runtime");
    const runtime = await ensureAIRuntime();
    if (runtime.status !== "ready" && !(runtime.status === "external" && runtime.healthy)) {
      throw new Error("AI 运行时尚未就绪，资料已保存，请稍后重试");
    }
  }
  const text = await collectStructured(gateway ?? getGateway(), `wiki:${randomUUID()}`, prompt, "work", options, 250_000);
  if (!text.trim() || /^mock\s*回复/.test(text)) throw new Error("AI 没有返回有效结果");
  return text.trim();
}

async function rules(store: VaultStore) {
  const agents = await store.readFile("Work/AGENTS.md");
  const schema = await store.readFile("Work/schema.md");
  if (!agents || !schema) throw new Error("工作知识库规则缺失，请重新打开 Work 页面");
  if (/Ingest produces proposals; nothing is committed/.test(agents)) throw new Error("现有 Work/AGENTS.md 仍使用旧审批规则，请在 Obsidian 或本地编辑器中更新为 AI 直接维护 Wiki 后重试");
  return `${agents}\n\n${schema}`;
}

type IngestResult = { summary: string; primary: string; pages: string[] };
export function ingest(store: VaultStore, sourceRel: string, gateway?: AgentGateway, background?: undefined, options?: StructuredOptions): Promise<IngestResult>;
export function ingest(store: VaultStore, sourceRel: string, gateway: AgentGateway | undefined, background: { expectedVersion: string; canCommit: () => boolean }): Promise<IngestResult | undefined>;
export function ingest(store: VaultStore, sourceRel: string, gateway?: AgentGateway,
  background?: { expectedVersion: string; canCommit: () => boolean }, options: StructuredOptions = {}) {
  return serial(store, async () => {
    await safePath(store, sourceRel);
    if (!sourceRel.startsWith(`${RAW}/`) || !sourceRel.endsWith(".md")) throw new Error("请选择一篇原始 Markdown 资料");
    const source = await store.readTextIfExists(sourceRel);
    if (!source?.trim()) throw new Error("原始资料不存在或为空");
    if (background && hash(source) !== background.expectedVersion) return;
    if (parseFrontmatter(source).data.parse_error) throw new Error(`来源解析失败：${String(parseFrontmatter(source).data.parse_error)}；原件已保留，可重试或上传 OCR 文本`);
    if (source.length > 100_000) throw new Error("单份来源超过 10 万字符，请分章节摄入");
    const context = await snapshot(store);
    const identity = sourceIdentity(source, sourceRel);
    const catalog = await listLearning(store);
    if (catalog.filter(f => f.kind === "source" && f.id === identity).length > 1)
      throw new Error("多份原始资料使用相同的来源 ID，请先在 Obsidian 中检查复制的文档");
    const receipt = sourceReceipt(await store.readFile(`${WIKI}/log.md`), sourceRel, source);
    const template = await loadPromptTemplate(store, "wiki-ingest");
    const payload = JSON.stringify({ sourceRel, source, previousPages: receipt?.pages ?? [], wiki: context });
    const prompt = `${await rules(store)}\n\n${renderPrompt(template, { payload })}`;
    const response = await ask(prompt, gateway, options);
    const parsed = output.parse(JSON.parse(response.replace(/^```(?:json)?\s*/, "").replace(/\s*```$/, "")));
    if (!parsed.pages.some(p => p.rel === parsed.primary) || parsed.primary.startsWith(`${WIKI}/来源/`))
      throw new Error("AI 缺少主要主题文档，未提交");
    const seen = new Set<string>();
    const created = parsed.pages.filter(page => !context[page.rel]);
    if (created.length > 1 || created.some(page => !page.rel.startsWith(`${WIKI}/主题/`) || page.rel !== parsed.primary))
      throw new Error("AI 尝试拆分碎片页；每次只允许新建一篇主要主题文档，未提交");
    const normalizeTitle = (title: string) => title.normalize("NFKC").replace(/[\s\p{P}\p{S}]/gu, "").toLocaleLowerCase();
    for (const page of created) {
      if (catalog.some(file => file.kind === "wiki" && !file.rel.startsWith(`${WIKI}/来源/`) && normalizeTitle(file.title) === normalizeTitle(page.title)))
        throw new Error("已有同名主题文档，请整合到已有页面，未提交");
    }
    const paths = [...new Set([...catalog.map(f => f.rel), ...parsed.pages.map(p => p.rel)])];
    for (const page of parsed.pages) {
      if (!writablePage(page.rel) || seen.has(page.rel)) throw new Error("AI 返回不允许或重复的知识页路径，未提交");
      await safePath(store, page.rel);
      seen.add(page.rel);
      const body = parseFrontmatter(page.content).body;
      const headings = parseKnowledgeMarkdown(body).children.filter(n => n.type === "heading");
      if (headings.filter(n => n.depth === 1).length !== 1 || !headings.some(n => n.depth === 2))
        throw new Error("AI 文档缺少清晰的一级、二级标题，未提交");
      for (const link of wikiLinks(body)) {
        if (!resolveWikiLink(link.target, paths, page.rel)) throw new Error(`AI 文档包含不存在或不明确的引用：${link.target}，未提交`);
      }
    }
    if (background && !background.canCommit()) return;
    if (await store.readTextIfExists(sourceRel) !== source) throw new Error("原始笔记已变化，请重新整理");
    // 目标页面级 CAS(下方 updateText expectedText)兜底覆盖安全;
    // 无关页面的并发编辑不再阻塞提交,避免 Obsidian 编辑轻易打挂摄入。
    for (const page of parsed.pages) {
      if (await store.readTextIfExists(page.rel) !== (context[page.rel] ?? null)) throw new Error("目标页面已变化，请重试");
    }
    const written: string[] = [];
    try {
      for (const page of parsed.pages) {
        await safePath(store, page.rel);
        const original = parseFrontmatter(page.content);
        const previous = context[page.rel] ? parseFrontmatter(context[page.rel]).data : {};
        const sourceIds = [...new Set([...metadataList(previous.source_ids), identity])];
        const sources = [...new Set([
          ...metadataList(previous.sources),
          ...metadataList(original.data.sources).filter(link => resolveWikiLink(link.replace(/^\[\[|\]\]$/g, "").split("|")[0], paths)?.startsWith(`${RAW}/`)),
          `[[${sourceRel.slice(5, -3)}]]`,
        ])];
        const sourceRefs = catalog.filter(f => f.kind === "source" && (
          sourceIds.includes(f.id) || sources.some(link => resolveWikiLink(link.replace(/^\[\[|\]\]$/g, "").split("|")[0], paths) === f.rel)
        ));
        let body = preserveEvidence(original.body, [
          ...(context[page.rel] ? [{ content: parseFrontmatter(context[page.rel]).body, citation: "本页已有资料（保留原始证据）" }] : []),
          ...(page.rel === parsed.primary ? [{ content: parseFrontmatter(source).body, citation: `[[${sourceRel.slice(5, -3)}|${catalog.find(f => f.rel === sourceRel)?.title.replace(/[[\]|\n\r]/g, " ") ?? "原始资料"}]]` }] : []),
        ]);
        const start = "<!-- workasis:sources:start -->", end = "<!-- workasis:sources:end -->";
        body = body.replace(/<!-- workasis:sources:start -->[\s\S]*?<!-- workasis:sources:end -->/g, "").trimEnd();
        body += `\n\n${start}\n## 参考资料索引\n\n${sourceRefs.map(f => `- [[${f.rel.slice(5, -3)}|${f.title.replace(/[[\]|\n\r]/g, " ")}]]`).join("\n")}\n${end}\n`;
        const text = serializeFrontmatter({ ...previous, ...original.data, title: page.title,
          author: "ai", source_ids: sourceIds, sources, updated: new Date().toISOString() }, body);
        await store.updateText(page.rel, () => text, { expectedText: context[page.rel] ?? null, backup: true });
        written.push(page.rel);
      }
      await refreshIndex(store);
      await appendLog(store, "ingest", sourceRel, `${parsed.summary}\n\n来源版本：${hash(source)}\n来源标识：${identity}\n\n更新：\n${written.map(p => `- ${p}`).join("\n")}`);
    } catch (error) {
      throw new Error(`整理提交中断，已保存 ${written.length} 页（保留备份，可重试）：${error instanceof Error ? error.message : String(error)}`);
    }
    return { summary: parsed.summary, primary: parsed.primary, pages: written };
  });
}

export function lintWiki(store: VaultStore, gateway?: AgentGateway, options: StructuredOptions = {}) {
  return serial(store, async () => {
    const context = await snapshot(store, true);
    if (!Object.keys(context).length) throw new Error("尚无资料可巡检");
    const template = await loadPromptTemplate(store, "wiki-lint");
    const report = await ask(`${await rules(store)}\n\n${renderPrompt(template, { payload: JSON.stringify(context) })}`, gateway, options);
    await appendLog(store, "lint", "知识库巡检", report);
    return report;
  });
}

