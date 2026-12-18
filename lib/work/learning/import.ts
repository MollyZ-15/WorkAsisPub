import { lookup } from "node:dns/promises";
import { isIP, BlockList } from "node:net";
import http from "node:http";
import https from "node:https";
import { randomUUID } from "node:crypto";
import { Readability } from "@mozilla/readability";
import { parseHTML } from "linkedom";
import { VaultStore } from "@/lib/vault/store";
import { parseFrontmatter, serializeFrontmatter } from "@/lib/vault/frontmatter";
import { safePath, RAW } from "./files";
import { captureDirectory, sourceDirectories, suggestDirectory } from "./catalog";
import { archiveImages } from "./images";

export const MAX_IMPORT_BYTES = 12 * 1024 * 1024;
const blocked = new BlockList();
for (const [address, prefix] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["224.0.0.0", 4], ["240.0.0.0", 4]] as const) blocked.addSubnet(address, prefix, "ipv4");
blocked.addSubnet("::", 128, "ipv6");
blocked.addSubnet("::1", 128, "ipv6");
blocked.addSubnet("fc00::", 7, "ipv6");
blocked.addSubnet("fe80::", 10, "ipv6");
blocked.addSubnet("ff00::", 8, "ipv6");
// Restrict IPv6 to global unicast and reject transition/mapped ranges.
export function publicAddress(address: string) {
  const family = isIP(address);
  if (family === 4) return !blocked.check(address, "ipv4");
  if (family !== 6 || !/^[23][0-9a-f]{3}:/i.test(address) || /^200[12]:/i.test(address) || /^2001:(?:db8|0):/i.test(address)) return false;
  return !blocked.check(address, "ipv6");
}

async function fetchPublic(input: string, redirects = 0, timeoutMs = 20_000): Promise<{ bytes: Buffer; type: string; url: string }> {
  const url = new URL(input);
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || (url.port && !["80", "443"].includes(url.port))) throw new Error("只支持公开 HTTP/HTTPS 网页的标准端口");
  if (redirects > 4) throw new Error("网页重定向过多");
  const hostname = url.hostname.replace(/^\[|\]$/g, "");
  const addresses = await lookup(hostname, { all: true });
  if (!addresses.length || addresses.some(a => !publicAddress(a.address))) throw new Error("不允许导入内网或本机地址");
  const pinned = addresses[0];
  const result = await new Promise<{ bytes: Buffer; type: string; location?: string }>((resolve, reject) => {
    const request = (url.protocol === "https:" ? https : http).get(url, {
      family: pinned.family,
      lookup: (_host, _opts, callback) => callback(null, pinned.address, pinned.family),
      // 常见站点（知乎等）按 UA 拦截，使用桌面浏览器 UA 并发送浏览器式 Accept/语言头。
      headers: {
        "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
        "Accept-Encoding": "identity",
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,text/plain,application/pdf;q=0.8,*/*;q=0.5",
        "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
      },
    }, response => {
      if ([301, 302, 303, 307, 308].includes(response.statusCode ?? 0)) {
        const location = response.headers.location;
        response.resume();
        if (!location) return reject(new Error("重定向缺少地址"));
        return resolve({ bytes: Buffer.alloc(0), type: "", location });
      }
      if ((response.statusCode ?? 500) >= 400) {
        response.resume();
        const status = response.statusCode;
        return reject(new Error(status === 401 || status === 403
          ? `网页返回 ${status}：站点要求登录或拒绝抓取，请在浏览器中打开后另存为 HTML 再导入`
          : `网页返回 ${status}`));
      }
      const chunks: Buffer[] = [];
      let size = 0;
      response.on("data", (chunk: Buffer) => {
        size += chunk.length;
        if (size > MAX_IMPORT_BYTES) request.destroy(new Error("网页超过 12 MB"));
        else chunks.push(chunk);
      });
      response.on("error", reject);
      response.on("end", () => resolve({ bytes: Buffer.concat(chunks), type: String(response.headers["content-type"] ?? "") }));
    });
    const timer = setTimeout(() => request.destroy(new Error("网页读取超时")), timeoutMs);
    request.on("error", reject);
    request.on("close", () => clearTimeout(timer));
  });
  if (result.location) return fetchPublic(new URL(result.location, url).href, redirects + 1, timeoutMs);
  return { ...result, url: url.href };
}

export async function extractDocument(bytes: Uint8Array, filename: string, type = "", baseUrl?: string) {
  if (bytes.length > MAX_IMPORT_BYTES) throw new Error("文件超过 12 MB");
  if (/\.pdf$/i.test(filename) || type.includes("application/pdf")) {
    const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
    const task = getDocument({ data: new Uint8Array(bytes), useSystemFonts: true });
    try {
      const pdf = await task.promise;
      if (pdf.numPages > 300) throw new Error("PDF 超过 300 页，请按章节导入");
      const pages: string[] = [];
      let size = 0;
      for (let n = 1; n <= pdf.numPages; n++) {
        const page = await pdf.getPage(n);
        const content = await page.getTextContent();
        const text = content.items.map(item => "str" in item ? item.str + (item.hasEOL ? "\n" : " ") : "").join("");
        pages.push(`## 第 ${n} 页\n\n${text}`);
        size += text.length;
        if (size > 100_000) throw new Error("PDF 文本超过 10 万字符，请按章节导入");
      }
      if (pages.join("").replace(/## 第 \d+ 页/g, "").trim().length < 40) throw new Error("PDF 无可提取文本，可能是扫描件；请提供 OCR 后的文本");
      return pages.join("\n\n") + "\n\n> 导入提示：PDF 当前仅提取文字，图表和代码版式可能缺失；请查阅原件核实。\n";
    } finally { await task.destroy(); }
  }
  const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  if (/\.html?$/i.test(filename) || type.includes("text/html")) {
    const { document } = parseHTML(text);
    const base = baseUrl ?? document.querySelector('link[rel="canonical"]')?.getAttribute("href")
      ?? document.querySelector('meta[property="og:url"]')?.getAttribute("content") ?? undefined;
    // Readability strips class attributes, so copy the code language to data-language first.
    for (const pre of document.querySelectorAll("pre")) {
      const code = pre.querySelector("code");
      const lang = /(?:language|lang)-([\w+-]+)/.exec(`${code?.getAttribute("class") ?? ""} ${pre.getAttribute("class") ?? ""}`)?.[1];
      if (lang && code && !code.getAttribute("data-language")) code.setAttribute("data-language", lang);
    }
    let missingImages = 0;
    for (const img of document.querySelectorAll("img")) {
      const src = img.getAttribute("data-src") || img.getAttribute("data-original") || img.getAttribute("data-lazy-src")
        || img.getAttribute("src") || img.getAttribute("srcset")?.split(",")[0]?.trim().split(/\s+/)[0];
      try {
        const url = new URL(src ?? "", base);
        if (!src || !["http:", "https:"].includes(url.protocol)) throw new Error("图片地址不可用");
        img.setAttribute("src", url.href);
      } catch {
        img.replaceWith(document.createTextNode(`[图片未能提取：${img.getAttribute("alt") || "请查看原件"}]`));
        missingImages++;
      }
    }
    for (const link of document.querySelectorAll("a[href]")) {
      try { link.setAttribute("href", new URL(link.getAttribute("href")!, base).href); } catch { /* Keep the source text. */ }
    }
    const article = new Readability(document as unknown as Document).parse();
    if (!article?.textContent?.trim()) throw new Error("无法提取网页正文，可复制正文作为文本导入");
    const title = article.title?.trim() || "网页";
    // 转 Markdown 保留标题/列表/表格结构；转换失败时退化为纯文本按行分段。
    try {
      const TurndownService = (await import("turndown")).default;
      const { gfm } = await import("@joplin/turndown-plugin-gfm");
      const turndown = new TurndownService({ headingStyle: "atx", codeBlockStyle: "fenced" });
      turndown.use(gfm);
      // Custom rule needed for fenced code with language tags.
      (turndown as unknown as { addRule: (name: string, rule: { filter: string; replacement: (content: string, node: Element) => string }) => void }).addRule("technical-code", {
        filter: "pre",
        replacement: (_content: string, node: Element) => {
          const code = node.querySelector("code");
          const lang = /(?:language|lang)-([\w+-]+)/.exec(`${code?.getAttribute("class") ?? ""} ${node.getAttribute("class") ?? ""}`)?.[1]
            ?? code?.getAttribute("data-language") ?? node.getAttribute("data-language") ?? "";
          const value = (code ?? node).textContent ?? "";
          const fence = "`".repeat(Math.max(3, ...[...value.matchAll(/`+/g)].map(m => m[0].length + 1)));
          return `\n\n${fence}${lang.replace(/[^\w+-]/g, "")}\n${value.replace(/\n$/, "")}\n${fence}\n\n`;
        },
      });
      const markdown = article.content ? turndown.turndown(article.content) : "";
      if (markdown.trim()) return `# ${title}\n\n${markdown.trim()}${missingImages ? "\n\n> 导入提示：部分图片缺少可用地址，请查看原始网页或文件。" : ""}`;
    } catch { /* 退化为纯文本 */ }
    const paragraphs = article.textContent.split(/\s*\n\s*/).filter(Boolean).join("\n\n");
    return `# ${title}\n\n${paragraphs}\n\n> 导入提示：网页格式转换失败，当前为纯文本，图表和代码版式可能缺失，请查看原件。`;
  }
  if (!/\.(md|txt)$/i.test(filename) && !type.startsWith("text/plain")) throw new Error("支持 Markdown、TXT、HTML 和文字型 PDF");
  if (text.includes("\u0000")) throw new Error("无法作为文本读取");
  return text;
}

export async function createNote(store: VaultStore, title: string, content: string, directory?: string) {
  if (!title.trim() || !content.trim() || content.length > 100_000) throw new Error("标题、正文不能为空，正文最多 10 万字符");
  if (title.trim().length > 200) throw new Error("标题最多 200 字");
  const target = await captureDirectory(store, directory ?? suggestDirectory(title, content, await sourceDirectories(store)).directory);
  const sid = randomUUID();
  const rel = await store.writeTextUnique(`${target}/${slugName(title)}-${sid.slice(0, 8)}.md`,
    serializeFrontmatter({ title: title.trim(), kind: "note", sid, created: new Date().toISOString() }, content));
  await safePath(store, rel);
  return rel;
}

/** 标题转可读文件名：保留中英文/数字/常见分隔符，其余折叠为 -，避免路径与链接字符问题。 */
export function slugName(title: string) {
  const base = title.replace(/\.[a-z0-9]{1,5}$/i, "").replace(/[/\\?%*:|"<>#^\[\]\n\r\t]/g, " ")
    .trim().replace(/\s+/g, "-").replace(/-{2,}/g, "-").replace(/^-|-$/g, "").slice(0, 60);
  return base || "未命名";
}

export async function importSource(store: VaultStore, input: { url: string } | { filename: string; bytes: Uint8Array }) {
  const id = randomUUID();
  let bytes: Uint8Array, filename: string, type = "", url: string | undefined;
  if ("url" in input) {
    const result = await fetchPublic(input.url);
    bytes = result.bytes; type = result.type; url = result.url;
    filename = type.includes("pdf") ? "source.pdf" : type.includes("text/plain") ? "source.txt" : "source.html";
  } else { bytes = input.bytes; filename = input.filename; }
  if (!bytes.length || bytes.length > MAX_IMPORT_BYTES) throw new Error("文件为空或超过 12 MB");
  const ext = /\.(pdf|md|txt|html?)$/i.exec(filename)?.[0]?.toLowerCase();
  if (!ext) throw new Error("支持 Markdown、TXT、HTML 和 PDF 文件");
  const original = `${RAW}/assets/${id}${ext}`;
  await safePath(store, original);
  await store.writeBinaryUnique(original, bytes);
  // Original survives all downstream parse/model errors.
  try {
    let content = await extractDocument(bytes, filename, type, url);
    if (!content.trim()) throw new Error("来源正文为空");
    if (content.length > 100_000) throw new Error("来源正文超过 10 万字符，请分章节导入");
    content = await archiveImages(store, content, link => fetchPublic(link, 0, 5_000));
    // 优先使用网页正文 H1（即网页标题）作为文件名与标题，回退到 URL/文件名。
    const h1 = /^#\s+(.+)$/m.exec(content)?.[1]?.trim();
    const fallback = "url" in input ? input.url : filename;
    const name = h1 && h1 !== "网页" ? h1 : fallback;
    const baseName = `${slugName(name)}-${id.slice(0, 8)}`;
    // URL 导入也走目录路由：标题/正文命中已有目录（如 02-各种学习/大模型）则归档进去，
    // 匹配不上时回落 03-资料 收件箱。目录校验失败（如目录被删）同样回落，不影响导入。
    let target = `${RAW}/03-资料`;
    try {
      const dirs = await sourceDirectories(store);
      const suggested = suggestDirectory(name, content, dirs);
      // 仅当规则有明确命中（项目/学习专题/会议纪要）时才离开收件箱；
      // suggestDirectory 的"其他"兜底对网页导入不适用，留在 03-资料 更可见。
      const fallback = dirs.find(d => d.endsWith("/其他")) ?? dirs[0];
      if (suggested.directory !== fallback) target = await captureDirectory(store, suggested.directory);
    } catch { /* 回落 03-资料 */ }
    const rel = await store.writeTextUnique(`${target}/${baseName}.md`,
      serializeFrontmatter({ title: name, sid: id, original, url, imported: new Date().toISOString() }, content));
    await safePath(store, rel);
    return { rel, original };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const baseName = `${slugName("url" in input ? input.url : filename)}-${id.slice(0, 8)}`;
    const rel = await store.writeTextUnique(`${RAW}/03-资料/${baseName}.md`,
      serializeFrontmatter({ title: filename, sid: id, original, url, parse_error: message }, `# 解析失败\n\n原件已保存，请修复来源或解析环境后重试。\n\n${message}`));
    await safePath(store, rel);
    return { rel, original };
  }
}

export async function retryExtraction(store: VaultStore, rel: string) {
  await safePath(store, rel);
  const before = await store.readTextIfExists(rel);
  if (!before) throw new Error("来源不存在");
  const { data } = parseFrontmatter(before);
  if (!data.parse_error) return;
  const original = String(data.original ?? "");
  if (!original.startsWith(`${RAW}/assets/`)) throw new Error("来源缺少原件路径");
  await safePath(store, original);
  const bytes = await store.readBinary(original);
  if (!bytes) throw new Error("原件不存在");
  let content = await extractDocument(bytes, original, "", typeof data.url === "string" ? data.url : undefined);
  if (content.length > 100_000) throw new Error("来源正文超过 10 万字符，请分章节导入");
  content = await archiveImages(store, content, link => fetchPublic(link, 0, 5_000));
  delete data.parse_error;
  await store.updateText(rel, () => serializeFrontmatter(data, content), { expectedText: before, backup: true });
}
