import { mkdir, mkdtemp, readFile, symlink, rm, rename } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { afterEach, describe, expect, it } from "vitest";
import { VaultStore } from "@/lib/vault/store";
import { ensureWorkScaffold } from "@/lib/work/scaffold";
import { createNote, importSource, publicAddress, extractDocument } from "@/lib/work/learning/import";
import { ingest, lintWiki } from "@/lib/work/learning/wiki";
import { hash, readLearningFile, listLearning, lastIngestSummary, lastLintReport, backlinks } from "@/lib/work/learning/files";
import { sourceIdentity, sourceReceipt } from "@/lib/work/learning/identity";
import { parseFrontmatter } from "@/lib/vault/frontmatter";
import { linkedMarkdown, preserveEvidence } from "@/lib/work/learning/markdown";
import { archiveImages } from "@/lib/work/learning/images";
import sharp from "sharp";
import { sourceDirectories, suggestDirectory } from "@/lib/work/learning/catalog";
import { previewRepair, applyRepair } from "@/lib/work/learning/maintenance";
import { editorUrl } from "@/lib/work/learning/editor";
import type { AgentGateway } from "@/lib/agent/gateway";

const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true }))); });
async function setup() {
  const root = await mkdtemp(path.join(os.tmpdir(), "work-wiki-")); roots.push(root);
  await ensureWorkScaffold(root);
  await mkdir(path.join(root, "Work/raw/02-各种学习/大模型"), { recursive: true });
  return new VaultStore(root);
}
function gateway(reply: string | Promise<string> | ((prompt: string) => Promise<string>)): AgentGateway {
  return { registerTools() {}, async *chat(_id, prompt, domain) { expect(domain).toBe("work"); yield typeof reply === "function" ? await reply(prompt) : await reply; } };
}
async function ingestion(store: VaultStore, source: string, extra: { rel: string; title: string; content: string }[] = []) {
  return JSON.stringify({ summary: "已整合来源与主题", primary: "Work/wiki/主题/研究.md", pages: [
    { rel: "Work/wiki/主题/研究.md", title: "研究", content: `# 研究\n\n## 核心观点\n\n证据有限，尚待验证。[[${source.slice(5, -3)}]]` },
    ...extra,
  ] });
}

describe("Work LLM Wiki", () => {
  it("routes meeting notes into existing folders, permits overrides, and rejects unsafe destinations", async () => {
    const store = await setup();
    const directories = await sourceDirectories(store);
    expect(directories.some(d => d.endsWith("/assets"))).toBe(false);
    const suggestion = suggestDirectory("项目周会", "参会人讨论了交付日期", directories);
    expect(suggestion.directory).toMatch(/^Work\/raw\/00-杂七杂八\/会议纪要\/20\d{2}\/\d{2}$/);
    const rel = await createNote(store, "项目周会", "参会人讨论了交付日期");
    expect(rel).toContain("/会议纪要/");
    const overridden = await createNote(store, "会议", "保留我的选择", "Work/raw/02-各种学习/大模型");
    expect(overridden).toContain("/02-各种学习/大模型/");
    for (const directory of ["Work/wiki/主题", "Work/raw/assets", "Work/raw/../../Life", "Work/raw/.hidden", "Work/raw/不存在"]) {
      await expect(createNote(store, "标题", "正文", directory)).rejects.toThrow();
    }
    await symlink(path.join(store.rootPath, "Work/raw/02-各种学习/大模型"), path.join(store.rootPath, "Work/raw/link"));
    expect(await sourceDirectories(store)).not.toContain("Work/raw/link");
    await expect(createNote(store, "标题", "正文", "Work/raw/link")).rejects.toThrow();
  });
  it("searches beyond previews and exposes real topic/project associations", async () => {
    const store = await setup();
    const rel = await createNote(store, "长文", `${"正文".repeat(200)}独特的尾部证据`);
    expect((await listLearning(store, "独特的尾部证据")).map(f => f.rel)).toEqual([rel]);
    await store.createIfMissing("Work/wiki/主题/设计.md", "---\ntitle: 设计\ntopics: [交互/编辑器]\nprojects: [知识库]\nsources:\n  - '[[raw/00-杂七杂八/其他/" + path.basename(rel, ".md") + "]]'\n---\n# 设计");
    const source = (await listLearning(store)).find(f => f.rel === rel)!;
    expect(source.topics).toContain("交互/编辑器");
    expect(source.projects).toContain("知识库");
  });
  it("uses the file name for Obsidian-authored sources instead of their first heading", async () => {
    const store = await setup();
    const folder = "Work/raw/01-我的项目/AI辅助研发/DemoProject";
    const rel = `${folder}/上篇-搭建专属于我的All in One工作台.md`;
    await store.createIfMissing(rel, [
      "# 一、为什么要做All in one工作台",
      "",
      "摘要：用过太多效率软件，但总有别扭的地方。",
      "",
      "正文第一段。",
    ].join("\n"));
    const source = (await listLearning(store)).find(f => f.rel === rel)!;
    expect(source.title).toBe("上篇-搭建专属于我的All in One工作台");
  });
  it("prefers an explicit frontmatter title over the file name and heading", async () => {
    const store = await setup();
    const rel = "Work/raw/01-我的项目/AI辅助研发/DemoProject/笔记.md";
    await store.createIfMissing(rel, "---\ntitle: 元数据标题\nsummary: 元数据摘要\n---\n# 章节标题\n\n正文");
    const source = (await listLearning(store)).find(f => f.rel === rel)!;
    expect(source.title).toBe("元数据标题");
  });
  it("keeps source identity and summary after external moves, then detects subsequent edits", async () => {
    const store = await setup();
    const rel = await createNote(store, "资料", "原文");
    const result = await ingest(store, rel, gateway(ingestion(store, rel)));
    const sourcePage = result.primary;
    const moved = "Work/raw/02-各种学习/大模型/新名字.md";
    await rename(path.join(store.rootPath, rel), path.join(store.rootPath, moved));
    expect((await listLearning(store)).find(f => f.rel === moved)?.status).toBe("已整理");
    await store.updateText(moved, content => `${content}\n人工补充`);
    expect((await listLearning(store)).find(f => f.rel === moved)?.status).toBe("已修改，待更新");
    const updated = await ingest(store, moved, gateway(ingestion(store, moved)));
    expect(updated.pages).toContain(sourcePage);
    expect((await store.listFiles("Work/wiki/来源")).length).toBe(0);
    expect(await store.readFile(sourcePage)).toContain(moved.slice(5, -3));
    expect((await listLearning(store)).find(f => f.rel === "Work/wiki/主题/研究.md")?.missingSources).toEqual([]);
    await store.deleteFile(moved);
    expect((await listLearning(store)).find(f => f.rel === sourcePage)?.missingSources).toHaveLength(1);
  });
  it("reuses legacy receipts and source pages after a byte-identical move", async () => {
    const store = await setup();
    const rel = await createNote(store, "旧资料", "证据");
    const legacyPage = `Work/wiki/来源/src_${hash(rel).slice(0, 16)}.md`;
    await store.createIfMissing(legacyPage, "# 旧来源");
    await store.createIfMissing("Work/wiki/log.md", `## [2026-10-20] ingest | ${rel}\n\n已整理\n\n来源版本：${hash(await store.readFile(rel))}\n\n更新：\n- ${legacyPage}\n`);
    const moved = "Work/raw/02-各种学习/大模型/旧资料.md";
    await rename(path.join(store.rootPath, rel), path.join(store.rootPath, moved));
    expect((await listLearning(store)).find(f => f.rel === moved)?.status).toBe("已整理");
    const result = await ingest(store, moved, gateway(ingestion(store, moved)));
    expect(result.primary).toBe("Work/wiki/主题/研究.md");
    expect(await store.readFile(legacyPage)).toBe("# 旧来源");
    expect(await store.listFiles("Work/wiki/来源")).toEqual([legacyPage]);
  });
  it("previews repairs without modifying originals and applies once with metadata and backups", async () => {
    const store = await setup();
    const rel = await createNote(store, "资料", "来源");
    const original = await store.readFile(rel);
    const wiki = "Work/wiki/主题/研究.md";
    await store.createIfMissing(wiki, "---\ntitle: 研究\ncustom: 人工字段\n---\n# 研究\n旧结论");
    const preview = await previewRepair(store, "补充不确定性", gateway(JSON.stringify({ summary: "补充限定", pages: [{ rel: wiki, content: "# 研究\n证据有限，待核实。" }] })));
    expect(await store.readFile(wiki)).toContain("旧结论");
    await applyRepair(store, preview.id);
    expect(await store.readFile(wiki)).toContain("待核实");
    expect(await store.readFile(wiki)).toContain("custom: 人工字段");
    expect(await store.readFile(rel)).toBe(original);
    expect(await store.listDir(".workasis-backups")).not.toHaveLength(0);
    await expect(applyRepair(store, preview.id)).rejects.toThrow("已应用");
  });
  it("rejects stale repair previews and attempts to modify original documents", async () => {
    const store = await setup();
    const source = await createNote(store, "资料", "原文");
    const wiki = "Work/wiki/主题/研究.md";
    await store.createIfMissing(wiki, "# 研究\n旧结论");
    await expect(previewRepair(store, "修改", gateway(JSON.stringify({ summary: "覆盖", pages: [{ rel: source, content: "坏内容" }] })))).rejects.toThrow("不允许");
    const preview = await previewRepair(store, "修复", gateway(JSON.stringify({ summary: "限定", pages: [{ rel: wiki, content: "# 研究\n待核实" }] })));
    await store.updateText(source, text => `${text}\n外部编辑`);
    await expect(applyRepair(store, preview.id)).rejects.toThrow("发生了变化");
    expect(await store.readFile(wiki)).toContain("旧结论");
  });
  it("builds an encoded Ignis file URL while preserving configured authentication path and vault", () => {
    const rel = "Work/raw/会议纪要/周会 & 计划.md";
    const result = new URL(editorUrl("https://example.test/ignis/?vault=Existing&entry=2", rel));
    expect(result.pathname).toBe("/ignis/");
    expect(result.searchParams.get("file")).toBe(rel);
    expect(result.searchParams.get("vault")).toBe("Existing");
    expect(result.searchParams.get("entry")).toBe("2");
    expect(() => editorUrl("javascript:alert(1)", rel)).toThrow();
  });
  it("creates notes without AI and keeps original and Life bytes unchanged on ingest", async () => {
    const store = await setup();
    await store.createIfMissing("life.md", "LIFE-ONLY");
    const rel = await createNote(store, "手写", "我的判断与资料事实");
    const before = await store.readFile(rel);
    expect((await listLearning(store)).filter(f => f.kind === "wiki")).toHaveLength(0);
    const result = await ingest(store, rel, gateway(async prompt => {
      expect(prompt).not.toContain("LIFE-ONLY");
      return ingestion(store, rel);
    }));
    expect(result.pages).toHaveLength(1);
    expect((await listLearning(store)).find(f => f.rel === rel)?.status).toBe("已整理");
    expect(await store.readFile(rel)).toBe(before);
    expect(await store.readFile("life.md")).toBe("LIFE-ONLY");
    expect(await store.readFile("Work/wiki/index.md")).toContain("研究");
    expect(await store.readFile("Work/wiki/log.md")).toContain("ingest");
    await ingest(store, rel, gateway(ingestion(store, rel)));
    expect(await store.listDir(".workasis-backups")).not.toHaveLength(0);
  });
  it("rejects raw/Life/project mutations before writing any page", async () => {
    const store = await setup(); const rel = await createNote(store, "原文", "保留");
    for (const bad of ["Work/raw/修改.md", "diary/秘密.md", "Work/wiki/项目/prj_x.md", "Work/wiki/主题/../../秘密.md"]) {
      await expect(ingest(store, rel, gateway(ingestion(store, rel, [{ rel: bad, title: "坏路径", content: "覆盖" }])))).rejects.toThrow();
      expect(await store.readFile("Work/wiki/主题/研究.md")).toBe("");
    }
  });
  it("rejects concurrent edits to the target page and leaves it untouched", async () => {
    const store = await setup(); const rel = await createNote(store, "资料", "原文");
    await store.createIfMissing("Work/wiki/主题/研究.md", "原有认识");
    await expect(ingest(store, rel, gateway(async () => {
      await store.updateText("Work/wiki/主题/研究.md", () => "人工更正");
      return ingestion(store, rel);
    }))).rejects.toThrow("目标页面已变化");
    expect(await store.readFile("Work/wiki/主题/研究.md")).toBe("人工更正");
  });
  it("tolerates concurrent edits to unrelated pages during ingest", async () => {
    const store = await setup(); const rel = await createNote(store, "资料", "原文");
    await store.createIfMissing("Work/wiki/主题/设计.md", "无关页面");
    const result = await ingest(store, rel, gateway(async () => {
      await store.updateText("Work/wiki/主题/设计.md", () => "无关编辑");
      return ingestion(store, rel);
    }));
    expect(result.pages).toContain("Work/wiki/主题/研究.md");
    expect(await store.readFile("Work/wiki/主题/设计.md")).toBe("无关编辑");
  });
  it("rejects source edits during ingest with an actionable message", async () => {
    const store = await setup(); const rel = await createNote(store, "资料", "原文");
    await expect(ingest(store, rel, gateway(async () => {
      await store.updateText(rel, () => "编辑后的原文");
      return ingestion(store, rel);
    }))).rejects.toThrow("原始笔记已变化");
  });
  it("preserves imported originals when parsing fails and automatically processable sources remain available", async () => {
    const store = await setup();
    const failed = await importSource(store, { filename: "bad.txt", bytes: new Uint8Array([255, 255]) });
    expect(await store.readFile(failed.rel)).toContain("parse_error");
    await expect(ingest(store, failed.rel, gateway("{}"))).rejects.toThrow("解析失败");
    expect(await store.listDir("Work/raw/assets")).toHaveLength(1);
    const imported = await importSource(store, { filename: "paper.md", bytes: Buffer.from("# 论文\n\n有价值的证据") });
    expect(await store.readFile(imported.rel)).toContain("有价值的证据");
    expect(await readFile(path.join(store.rootPath, imported.original), "utf8")).toBe("# 论文\n\n有价值的证据");
  });
  it("fails clearly for unavailable model and malformed output, retaining sources", async () => {
    const store = await setup(); const rel = await createNote(store, "资料", "原文");
    await expect(ingest(store, rel, gateway("mock 回复：测试"))).rejects.toThrow("有效结果");
    await expect(ingest(store, rel, gateway("不是 JSON"))).rejects.toThrow();
    expect(await store.readFile(rel)).toContain("原文");
    expect(await store.readFile("Work/wiki/log.md")).toBe("");
  });
  it("appends lint logs after ingest", async () => {
    const store = await setup(); const rel = await createNote(store, "资料", "原文");
    await ingest(store, rel, gateway(ingestion(store, rel)));
    expect(await lintWiki(store, gateway("# 巡检\n[[wiki/主题/研究]] 缺少独立证据。"))).toContain("缺少独立证据");
    const log = await store.readFile("Work/wiki/log.md");
    for (const action of ["ingest", "lint"]) expect(log).toContain(action);
    const last = await lastLintReport(store);
    expect(last?.report).toContain("缺少独立证据");
    expect(last?.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(await lastLintReport(await setup())).toBeNull();
  });
  it("rejects symlink and traversal reads", async () => {
    const store = await setup();
    await store.createIfMissing("secret.md", "secret");
    await symlink(path.join(store.rootPath, "secret.md"), path.join(store.rootPath, "Work/raw/secret.md"));
    await expect(readLearningFile(store, "Work/raw/secret.md")).rejects.toThrow("符号链接");
    await expect(readLearningFile(store, "Work/raw/../../secret.md")).rejects.toThrow();
  });
  it("blocks private/mapped/transition IP addresses while allowing public targets", () => {
    for (const ip of ["127.0.0.1", "10.1.2.3", "169.254.169.254", "192.168.1.1", "::1", "::ffff:127.0.0.1", "2002:7f00:1::", "2001:0::1"]) expect(publicAddress(ip)).toBe(false);
    expect(publicAddress("1.1.1.1")).toBe(true);
    expect(publicAddress("2606:4700:4700::1111")).toBe(true);
  });
  it("extracts readable HTML without scripts", async () => {
    const text = await extractDocument(Buffer.from(`<html><head><title>研究文章</title></head><body><article><h1>研究文章</h1><p>${"这是关于研究的详细证据和方法。".repeat(80)}</p></article><script>malicious()</script></body></html>`), "source.html");
    expect(text).toContain("详细证据"); expect(text).not.toContain("malicious");
  });
  it("excludes index and log from listLearning, includes mtime", async () => {
    const store = await setup(); const rel = await createNote(store, "资料", "原文");
    await ingest(store, rel, gateway(ingestion(store, rel)));
    const list = await listLearning(store);
    expect(list.find(f => f.rel.endsWith("index.md"))).toBeUndefined();
    expect(list.find(f => f.rel.endsWith("log.md"))).toBeUndefined();
    const wiki = list.filter(f => f.kind === "wiki");
    expect(wiki.length).toBeGreaterThan(0);
    expect(wiki[0].mtime).toBeGreaterThan(0);
  });
  it("finds lastIngestSummary for a wiki page from log", async () => {
    const store = await setup(); const rel = await createNote(store, "资料", "原文");
    await ingest(store, rel, gateway(ingestion(store, rel)));
    const wikiRel = "Work/wiki/主题/研究.md";
    const diff = await lastIngestSummary(store, wikiRel);
    expect(diff).not.toBeNull();
    expect(diff!.summary).toContain("已整合来源与主题");
    expect(diff!.date).toBeTruthy();
  });
  it("finds backlinks between wiki pages", async () => {
    const store = await setup(); const rel = await createNote(store, "资料", "原文");
    await ingest(store, rel, gateway(ingestion(store, rel)));
    await store.createIfMissing("Work/wiki/概念/双向链接.md", "# 双向链接\n参见 [[Work/wiki/主题/研究.md#核心观点|研究结论]]。");
    const refs = await backlinks(store, "Work/wiki/主题/研究.md");
    expect(refs.some(r => r.rel === "Work/wiki/概念/双向链接.md")).toBe(true);
    // Does not include self
    expect(refs.some(r => r.rel === "Work/wiki/主题/研究.md")).toBe(false);
  });

  it("integrates two sources into one wiki with both citations, original bytes, evidence and backlinks", async () => {
    const store = await setup();
    const a = await createNote(store, "方法原理", "# 方法\n\n原有结论\n\n```python\nprint('原理')\n```");
    const b = await createNote(store, "方法实践", "# 实践\n\n| 测试条件 | 准确率 |\n| --- | --- |\n| 100 样本 | 92% |\n\n![流程](https://example.test/chart.png)");
    const before = await Promise.all([store.readFile(a), store.readFile(b)]);
    const first = await ingest(store, a, gateway(ingestion(store, a)));
    await store.updateText(first.primary, text => text.replace("证据有限", "人工纠正：只在小样本有效。证据有限"));
    const second = await ingest(store, b, gateway(async prompt => {
      expect(prompt).toContain("人工纠正");
      expect(prompt).toContain(a.slice(5, -3));
      expect(prompt).toContain("原样保留重要");
      const reply = JSON.parse(await ingestion(store, b));
      reply.pages[0].content += "\n\n## 实践与局限\n\n人工纠正：只在小样本有效。准确率 92%，测试为 100 样本。";
      return JSON.stringify(reply);
    }));
    expect(second.primary).toBe(first.primary);
    expect((await listLearning(store)).filter(f => f.kind === "wiki")).toHaveLength(1);
    const result = await store.readFile(first.primary);
    expect(result).toContain("人工纠正");
    expect(result).toContain("print('原理')");
    expect(result).toContain("| 100 样本 | 92% |");
    expect(result).toContain("https://example.test/chart.png");
    expect(result).toContain(`[[${a.slice(5, -3)}|方法原理]]`);
    expect(result).toContain(`[[${b.slice(5, -3)}|方法实践]]`);
    expect(parseFrontmatter(result).data.source_ids).toHaveLength(2);
    expect(await Promise.all([store.readFile(a), store.readFile(b)])).toEqual(before);
    for (const source of [a, b]) expect(await backlinks(store, source)).toEqual([{ rel: first.primary, title: "研究" }]);
  });

  it("rejects fragment expansion, duplicate titles, poor structure and dangling links without writing", async () => {
    const store = await setup(), rel = await createNote(store, "资料", "原文");
    const fragment = { rel: "Work/wiki/概念/名词.md", title: "名词", content: "# 名词\n\n## 解释\n名词" };
    await expect(ingest(store, rel, gateway(ingestion(store, rel, [fragment])))).rejects.toThrow("碎片页");
    expect((await listLearning(store)).filter(f => f.kind === "wiki")).toHaveLength(0);
    for (const content of ["# 只有标题\n一句话", "# 研究\n\n## 核心观点\n[[wiki/主题/不存在]]"]) {
      const response = JSON.parse(await ingestion(store, rel));
      response.pages[0].content = content;
      await expect(ingest(store, rel, gateway(JSON.stringify(response)))).rejects.toThrow();
    }
    await store.createIfMissing("Work/wiki/概念/已有研究.md", "---\ntitle: 研究\n---\n# 研究\n\n## 方法\n正文");
    await expect(ingest(store, rel, gateway(ingestion(store, rel)))).rejects.toThrow("同名");
    expect(await store.readFile("Work/wiki/主题/研究.md")).toBe("");
    expect(await store.readFile("Work/wiki/log.md")).toBe("");
  });

  it("resolves headings and aliases but ignores ambiguous links, escapes and code samples", async () => {
    const store = await setup();
    const target = "Work/wiki/主题/研究.md";
    await store.createIfMissing(target, "# 研究");
    await store.createIfMissing("Work/wiki/综合/研究.md", "# 同名");
    await store.createIfMissing("Work/wiki/主题/代码.md", "# 代码\n\n`[[wiki/主题/研究]]`\n\n```md\n[[wiki/主题/研究]]\n```\n\n\\[[wiki/主题/研究]]\n\n[[研究]]");
    expect(await backlinks(store, target)).toEqual([]);
    const input = "[[wiki/主题/研究#方法|方法说明]]\n\n`[[wiki/主题/研究]]`\n\n```md\n[[wiki/主题/研究]]\n```";
    const converted = linkedMarkdown(input, [{ rel: target, title: "研究" }]);
    expect(converted).toContain("[方法说明](/work/knowledge?rel=Work%2Fwiki%2F");
    expect(converted).toContain("#%E6%96%B9%E6%B3%95)");
    expect(converted).toContain("`[[wiki/主题/研究]]`");
    expect(converted).toContain("```md\n[[wiki/主题/研究]]\n```");
  });

  it("keeps table, reference image and code evidence without duplicating unchanged material", () => {
    const source = "![图][chart]\n\n[chart]: https://example.test/a.png\n\n| 数据 | 值 |\n| --- | --- |\n| 样本 | 42 |\n\n```js\nconst value = 42;\n```";
    const first = preserveEvidence("# 主题\n\n## 证据\n解释", [{ content: source, citation: "[[raw/资料]]" }]);
    const second = preserveEvidence(first, [{ content: source, citation: "[[raw/资料]]" }]);
    expect(second).toBe(first);
    expect(first).toContain("![图](<https://example.test/a.png>)");
    expect(first).toContain("const value = 42;");
    expect(first).toContain("| 样本 | 42 |");
  });

  it("extracts lazy images, captions, tables and exact technical code from HTML", async () => {
    const html = `<html><head><title>技术实践</title></head><body><article><h1>技术实践</h1><p>${"技术说明与运行条件。".repeat(100)}</p><h2>测量</h2><table><thead><tr><th>样本</th><th>准确率</th></tr></thead><tbody><tr><td>100</td><td>92%</td></tr></tbody></table><figure><img data-src="/images/chart.png" alt="实验图"><figcaption>图 1：测试结果</figcaption></figure><pre class="language-python"><code>if ready:\n    print("ok")\n</code></pre></article></body></html>`;
    const text = await extractDocument(Buffer.from(html), "source.html", "", "https://example.test/article");
    expect(text).toContain("https://example.test/images/chart.png");
    expect(text).toContain("图 1：测试结果");
    expect(text).toContain("92%");
    expect(text).toContain("```python\nif ready:\n    print(\"ok\")");
  });

  it("archives real image bytes, deduplicates downloads, and discloses failures without losing content", async () => {
    const store = await setup();
    const png = await sharp({ create: { width: 2, height: 2, channels: 3, background: "#ffffff" } }).png().toBuffer();
    const fetched: string[] = [];
    const result = await archiveImages(store, "![图](https://example.test/a)\n\n![重复](https://example.test/a)\n\n![坏图](https://example.test/b)", async url => {
      fetched.push(url);
      if (url.endsWith("/b")) throw new Error("unavailable");
      return { bytes: png, type: "image/png" };
    });
    expect(fetched).toHaveLength(2);
    const files = await store.listFiles("Work/raw/assets");
    expect(files).toHaveLength(1);
    expect(await store.readBinary(files[0])).toEqual(png);
    expect(result.split(files[0])).toHaveLength(3);
    expect(result).toContain("https://example.test/b");
    expect(result).toContain("1 张图片未能保存");
  });
});

it("extracts PDF text with page locations using the actual PDF runtime", async () => {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  const stream = "BT /F1 12 Tf 50 700 Td (This paper presents evidence and limitations of a research method.) Tj ET";
  objects.push(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
  let pdf = "%PDF-1.4\n";
  const offsets = [0];
  objects.forEach((object, n) => { offsets.push(pdf.length); pdf += `${n + 1} 0 obj\n${object}\nendobj\n`; });
  const xref = pdf.length;
  pdf += `xref\n0 6\n0000000000 65535 f \n${offsets.slice(1).map(n => `${String(n).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  const text = await extractDocument(Buffer.from(pdf), "paper.pdf");
  expect(text).toContain("第 1 页");
  expect(text).toContain("evidence and limitations");
});
