import { structuredResponse, wantsStructuredStream } from "@/lib/agent/structured-response";
import { appDbPath, vaultPath } from "@/lib/env";
import { enqueueVaultJob, jobContentVersion, vaultJobStatus } from "@/lib/vault/background-jobs";
import { VaultStore } from "@/lib/vault/store";
import { ensureWorkScaffold } from "@/lib/work/scaffold";
import { listLearning, readLearningFile, safePath, lastIngestSummary, lastLintReport, backlinks, learningTitle } from "@/lib/work/learning/files";
import { createNote, importSource, retryExtraction, MAX_IMPORT_BYTES } from "@/lib/work/learning/import";
import { ingest, lintWiki } from "@/lib/work/learning/wiki";
import { sourceDirectories, suggestDirectory, learningDirectories, createLearningFolder, createLearningNote } from "@/lib/work/learning/catalog";
import { previewRepair, applyRepair } from "@/lib/work/learning/maintenance";
import { parseFrontmatter } from "@/lib/vault/frontmatter";
import { ignisUrl } from "@/lib/work/learning/ignis-url";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function GET(request: Request) {
  try {
    const store = new VaultStore(vaultPath());
    const params = new URL(request.url).searchParams;
    const job = params.get("job");
    if (job !== null) return Response.json({ status: vaultJobStatus(appDbPath(), store, job) ?? null });
    const rel = params.get("rel");
    if (rel) {
      if (new URL(request.url).searchParams.get("download") === "1") {
        await safePath(store, rel);
        if (!rel.startsWith("Work/raw/assets/")) throw new Error("只允许下载原件");
        const bytes = await store.readBinary(rel);
        if (!bytes) return Response.json({ error: "原件不存在" }, { status: 404 });
        return new Response(new Uint8Array(bytes), { headers: { "content-type": "application/octet-stream", "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(rel.split("/").at(-1)!)}`, "x-content-type-options": "nosniff" } });
      }
      if (!rel.endsWith(".md")) return Response.json({ error: "请选择 Markdown 文件" }, { status: 400 });
      const content = await readLearningFile(store, rel);
      if (content === null) return Response.json({ error: "文件不存在" }, { status: 404 });
      const [diff, refs] = await Promise.all([
        rel.startsWith("Work/wiki/") ? lastIngestSummary(store, rel) : null,
        backlinks(store, rel),
      ]);
      const { data, body } = parseFrontmatter(content);
      return Response.json({ rel, content, title: learningTitle(rel, data, body), diff, backlinks: refs });
    }
    const query = new URL(request.url).searchParams.get("q") ?? "";
    return Response.json({ files: await listLearning(store, query.slice(0, 500)), directories: await sourceDirectories(store), treeDirectories: await learningDirectories(store), ignisUrl: ignisUrl(), lintReport: await lastLintReport(store) });
  } catch (error) { return Response.json({ error: error instanceof Error ? error.message : String(error) }, { status: 400 }); }
}

export async function POST(request: Request) {
  const store = new VaultStore(vaultPath());
  let captured: { rel: string; original: string } | undefined;
  const background = new URL(request.url).searchParams.get("background") === "1";
  async function queueIngest(rel: string) {
    const content = await readLearningFile(store, rel);
    if (content === null) throw new Error("原始资料不存在");
    const job = enqueueVaultJob(appDbPath(), store, {
      kind: "knowledge", domain: "work", target: rel, version: jobContentVersion(content),
    }, true);
    return { job };
  }
  async function respondToCapture(capture: { rel: string; original: string }) {
    if (!background) return Response.json({ ...capture, ...await ingest(store, capture.rel) });
    try { return Response.json({ ...capture, ...await queueIngest(capture.rel) }); }
    catch { return Response.json({ ...capture, job: null }); }
  }
  try {
    const status = await ensureWorkScaffold(store.rootPath);
    if (!status.ready) throw new Error(status.error ?? "无法初始化工作目录");
    if (Number(request.headers.get("content-length")) > MAX_IMPORT_BYTES + 100_000) throw new Error("请求超过上传限制");
    if (request.headers.get("content-type")?.includes("multipart/form-data")) {
      const form = await request.formData();
      const file = form.get("file");
      if (!(file instanceof File) || file.size > MAX_IMPORT_BYTES) throw new Error("请选择不超过 12 MB 的文件");
      captured = await importSource(store, { filename: file.name, bytes: new Uint8Array(await file.arrayBuffer()) });
      return await respondToCapture(captured);
    }
    const body = await request.json();
    const str = (key: string) => {
      if (typeof body?.[key] !== "string") throw new Error(`缺少 ${key}`);
      return body[key] as string;
    };
    switch (body?.action) {
      case "create-note": return Response.json({ rel: await createLearningNote(store, str("rel")) });
      case "create-folder": return Response.json({ rel: await createLearningFolder(store, str("rel")) });
      case "note": {
        const rel = await createNote(store, str("title"), str("content"), body.directory === undefined ? undefined : str("directory"));
        if (!background) return Response.json({ rel });
        try { return Response.json({ rel, ...await queueIngest(rel) }); }
        catch { return Response.json({ rel, job: null }); }
      }
      case "route": return Response.json(suggestDirectory(str("title"), str("content"), await sourceDirectories(store)));
      case "repair-preview": {
        const instruction = str("instruction");
        if (wantsStructuredStream(request)) return structuredResponse(request,
          options => previewRepair(store, instruction, undefined, options), "未生成可校验的修复建议，请检查说明后重试");
        return Response.json(await previewRepair(store, instruction));
      }
      case "repair-apply": return Response.json(await applyRepair(store, str("id")));
      case "import":
        captured = await importSource(store, { url: str("url") });
        return await respondToCapture(captured);
      case "import-paste": {
        // 浏览器里剪藏（如 Obsidian Web Clipper 复制）后的 HTML/Markdown 直接粘贴导入，
        // 复用文件导入路径，保留原件归档与自动整理流水线。
        const content = str("content");
        if (!content.trim() || content.length > MAX_IMPORT_BYTES) throw new Error("粘贴内容为空或超过 12 MB");
        const looksHtml = /<\s*(html|body|article|div|p|h1|table|main)\b/i.test(content.slice(0, 2000));
        captured = await importSource(store, { filename: looksHtml ? "paste.html" : "paste.md", bytes: new TextEncoder().encode(content) });
        return await respondToCapture(captured);
      }
      case "ingest": {
        const rel = str("rel");
        if (!rel.startsWith("Work/raw/") || !rel.endsWith(".md")) throw new Error("请选择原始 Markdown 资料");
        await retryExtraction(store, rel);
        if (!background && wantsStructuredStream(request)) return structuredResponse(request,
          options => ingest(store, rel, undefined, undefined, options), "知识整理未完成，请重试");
        return Response.json(background ? await queueIngest(rel) : await ingest(store, rel));
      }
      case "lint": {
        if (wantsStructuredStream(request)) return structuredResponse(request,
          async options => ({ report: await lintWiki(store, undefined, options) }), "知识巡检未完成，请重试");
        return Response.json({ report: await lintWiki(store) });
      }
      case "edit": {
        const rel = str("rel");
        if (!rel.startsWith("Work/raw/") || !rel.endsWith(".md")) throw new Error("网页编辑只用于原始笔记");
        await safePath(store, rel);
        const text = str("content");
        if (text.length > 100_000) throw new Error("正文超过 10 万字符");
        await store.updateText(rel, () => text, { expectedText: str("expected"), backup: true });
        return Response.json({ rel });
      }
      default: throw new Error("未知操作");
    }
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : String(error), ...captured }, { status: captured ? 502 : 400 });
  }
}
