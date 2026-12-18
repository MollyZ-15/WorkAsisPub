import { VaultDocumentCache } from "../../vault/document-cache";
import { lstat, stat } from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { VaultStore } from "@/lib/vault/store";
import { parseFrontmatter } from "@/lib/vault/frontmatter";
import { metadataList, sourceIdentity, sourceReceipt } from "./identity";
import { resolveWikiLink, wikiLinks } from "./markdown";

export const RAW = "Work/raw";
export const WIKI = "Work/wiki";
export const INDEX = `${WIKI}/index.md`;
export const LOG = `${WIKI}/log.md`;
export const hash = (text: string) => createHash("sha256").update(text).digest("hex");

function textValue(value: unknown) {
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return "";
}

/** Obsidian notes are named by their file title; wiki pages may still fall back to their first heading. */
export function learningTitle(rel: string, data: Record<string, unknown>, body: string) {
  const explicit = textValue(data.title);
  if (explicit) return explicit;
  if (rel.startsWith(`${RAW}/`)) return path.basename(rel, ".md");
  return /^#\s+(.+)$/m.exec(body)?.[1]?.trim() || path.basename(rel, ".md");
}

export async function safePath(store: VaultStore, rel: string) {
  if (!/^Work\/(raw|wiki)\/.+/.test(rel) || /[\\\u0000-\u001f]/.test(rel)
    || rel.split("/").some(p => !p || p === "." || p === ".." || p.startsWith(".")))
    throw new Error("只允许访问 Work 原始资料和知识库中的文件");
  let current = store.rootPath;
  for (const part of rel.split("/")) {
    current = path.join(current, part);
    try { if ((await lstat(current)).isSymbolicLink()) throw new Error("不支持符号链接路径"); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
  }
  return rel;
}

export async function readLearningFile(store: VaultStore, rel: string) {
  await safePath(store, rel);
  return store.readTextIfExists(rel);
}

const learningDocuments = new VaultDocumentCache<{ text: string; data: Record<string, unknown>; body: string }>();

function catalogDocument(store: VaultStore, rel: string) {
  return learningDocuments.read(store, rel, "", async () => {
    const text = await readLearningFile(store, rel) ?? "";
    return { text, ...parseFrontmatter(text) };
  });
}

export async function listLearning(store: VaultStore, query = "") {
  const files = [...await store.listFiles(RAW), ...await store.listFiles(WIKI)].filter(rel =>
    rel.endsWith(".md") && !rel.startsWith(`${RAW}/assets/`) && rel !== INDEX && rel !== LOG);
  const log = await readLearningFile(store, LOG) ?? "";
  const entries = await Promise.all(files.map(async rel => {
    const { text, data, body } = await catalogDocument(store, rel);
    const mtime = await stat(path.join(store.rootPath, rel)).then(s => s.mtimeMs).catch(() => 0);
    const receipt = sourceReceipt(log, rel, text ?? "");
    const links = [...body.matchAll(/\[\[(?:Work\/)?wiki\/(主题|项目)\/([^\]|#]+)(?:[^\]]*)\]\]/g)];
    const title = learningTitle(rel, data, body);
    return {
      rel,
      id: rel.startsWith(`${RAW}/`) ? sourceIdentity(text ?? "", rel) : rel,
      title,
      kind: rel.startsWith(`${RAW}/`) ? "source" as const : "wiki" as const,
      mtime,
      status: rel.startsWith(`${RAW}/`)
        ? data.parse_error ? "解析失败" : receipt?.version === hash(text ?? "") ? "已整理" : receipt ? "已修改，待更新" : "待整理"
        : undefined,
      preview: body.replace(/^#+\s*/gm, "").slice(0, 180),
      topics: [...new Set([...metadataList(data.topics), ...links.filter(m => m[1] === "主题").map(m => m[2].replace(/\.md$/, ""))])],
      projects: [...new Set([...metadataList(data.projects), ...links.filter(m => m[1] === "项目").map(m => m[2].replace(/\.md$/, ""))])],
      sourceIds: metadataList(data.source_ids),
      sourcePaths: metadataList(data.sources).map(s => s.replace(/^\[\[/, "").replace(/\]\]$/, "").split("|")[0].replace(/\.md$/, "")).map(s => s.startsWith("Work/") ? `${s}.md` : `Work/${s}.md`),
      matches: !query || `${rel}\n${title}\n${body}`.toLocaleLowerCase().includes(query.toLocaleLowerCase()),
    };
  }));
  for (const entry of entries) {
    if (entry.rel.startsWith("Work/wiki/主题/")) entry.topics = [...new Set([...entry.topics, entry.title])];
    if (entry.rel.startsWith("Work/wiki/项目/")) entry.projects = [...new Set([...entry.projects, entry.title])];
  }
  // Link original documents to the topic/project pages that cite them without
  // duplicating files or rewriting user-authored metadata.
  for (const entry of entries.filter(e => e.kind === "source")) {
    const references = entries.filter(e => e.sourceIds.includes(entry.id) || e.sourcePaths.includes(entry.rel));
    entry.topics = [...new Set([...entry.topics, ...references.flatMap(e => e.topics)])];
    entry.projects = [...new Set([...entry.projects, ...references.flatMap(e => e.projects)])];
  }
  const ids = new Set(entries.filter(e => e.kind === "source").map(e => e.id));
  const paths = new Set(entries.map(e => e.rel));
  return entries.filter(e => e.matches).map(({ matches: _matches, sourceIds, sourcePaths, ...entry }) => ({
    ...entry,
    missingSources: sourceIds.length ? sourceIds.filter(id => !ids.has(id)) : sourcePaths.filter(rel => !paths.has(rel)),
  }));
}

/** 从 log.md 找某 wiki 页最近一次 ingest 的 summary（第一段，不含来源版本和更新列表）。 */
export async function lastIngestSummary(store: VaultStore, wikiRel: string) {
  const log = await readLearningFile(store, LOG) ?? "";
  const sections = log.split(/^## /m).slice(1).reverse(); // newest first
  for (const section of sections) {
    if (!section.startsWith("[") || !section.includes("] ingest |")) continue;
    if (!section.includes(wikiRel)) continue;
    const body = section.split("\n").slice(1).join("\n").trim();
    const summary = body.split(/\n\n来源版本：/)[0]?.trim();
    const date = /^\[([^\]]+)\]/.exec(section)?.[1] ?? "";
    if (summary) return { summary, date };
  }
  return null;
}

/** 最近一次 lint 巡检报告（log.md 里最新一条 lint 记录），供界面常驻展示。 */
export async function lastLintReport(store: VaultStore) {
  const log = await readLearningFile(store, LOG) ?? "";
  const sections = log.split(/^## /m).slice(1).reverse(); // newest first
  for (const section of sections) {
    if (!section.startsWith("[") || !section.includes("] lint |")) continue;
    const report = section.split("\n").slice(1).join("\n").trim();
    const date = /^\[([^\]]+)\]/.exec(section)?.[1] ?? "";
    if (report) return { report, date };
  }
  return null;
}

/** 扫描 wiki/ 里所有页，找出引用了 targetRel 的页（反向链接）。 */
export async function backlinks(store: VaultStore, targetRel: string) {
  const wikiFiles = (await store.listFiles(WIKI)).filter(rel => rel.endsWith(".md") && rel !== INDEX && rel !== LOG && rel !== targetRel);
  const paths = [...await store.listFiles(WIKI), ...await store.listFiles(RAW)].filter(rel => rel.endsWith(".md"));
  const results: { rel: string; title: string }[] = [];
  for (const rel of wikiFiles) {
    const { data, body } = await catalogDocument(store, rel);
    if (wikiLinks(body).some(link => resolveWikiLink(link.target, paths, rel) === targetRel)) {
      results.push({ rel, title: learningTitle(rel, data, body) });
    }
  }
  return results;
}

export async function snapshot(store: VaultStore, includeRaw = false) {
  const files = (await listLearning(store)).filter(file => includeRaw || file.kind === "wiki");
  const texts: Record<string, string> = {};
  let size = 0;
  // Index first, followed by pages. Never silently truncate evidence.
  files.sort((a, b) => Number(b.rel === INDEX) - Number(a.rel === INDEX));
  for (const file of files) {
    const text = (await readLearningFile(store, file.rel))!;
    size += text.length;
    if (size > 180_000) throw new Error("本次知识上下文超过 18 万字符，请拆分知识库后重试；未截断资料或写入结果");
    texts[file.rel] = text;
  }
  return texts;
}

export function writablePage(rel: string) {
  // Structured project pages belong to the project's own writer.
  return /^Work\/wiki\/(来源|主题|概念|人物|机构|综合)\/[^\[\]#|]+\.md$/.test(rel);
}

export async function refreshIndex(store: VaultStore) {
  const pages = (await listLearning(store)).filter(f => f.kind === "wiki" && f.rel !== INDEX && f.rel !== LOG);
  const text = `# 知识库索引\n\n${pages.map(p => `- [[${p.rel.slice("Work/".length, -3)}|${p.title.replace(/[\[\]|\n\r]/g, " ")}]] — ${p.preview.replace(/\s+/g, " ").slice(0, 100)}`).join("\n")}\n`;
  await safePath(store, INDEX);
  const before = await store.readTextIfExists(INDEX);
  const start = "<!-- workasis:index:start -->";
  const end = "<!-- workasis:index:end -->";
  const block = `${start}\n${text}\n${end}`;
  let next: string;
  if (before?.includes(start) && before.includes(end)) {
    const a = before.indexOf(start), b = before.indexOf(end, a);
    if (b < a) throw new Error("知识索引标记损坏，请修复后重试");
    next = before.slice(0, a) + block + before.slice(b + end.length);
  } else next = `${before ?? ""}${before ? "\n\n" : ""}${block}\n`;
  await store.updateText(INDEX, () => next, { expectedText: before, backup: true });
}

export async function appendLog(store: VaultStore, operation: string, title: string, detail: string) {
  await safePath(store, LOG);
  const date = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Shanghai" }).format(new Date());
  await store.updateText(LOG, current => `${current || "# 知识库操作日志\n"}\n## [${date}] ${operation} | ${title.replace(/[\r\n]/g, " ")}\n\n${detail}\n`, { checked: true });
}
