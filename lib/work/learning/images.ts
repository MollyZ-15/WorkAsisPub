import sharp from "sharp";
import { randomUUID } from "node:crypto";
import { VaultStore } from "@/lib/vault/store";
import { parseKnowledgeMarkdown, walkMarkdown } from "./markdown";

type FetchImage = (url: string) => Promise<{ bytes: Buffer; type: string }>;

/** Cache a bounded number of article images; failed images stay linked and are disclosed. */
export async function archiveImages(store: VaultStore, markdown: string, fetchImage: FetchImage) {
  const urls = new Set<string>();
  const tree = parseKnowledgeMarkdown(markdown);
  const definitions = new Map(tree.children.flatMap(n => n.type === "definition" ? [[n.identifier, n] as const] : []));
  const replacements: { start: number; end: number; url: string; alt: string; title?: string | null }[] = [];
  walkMarkdown(tree, node => {
    if (node.type !== "image" && node.type !== "imageReference") return;
    const image = node.type === "image" ? node : definitions.get(node.identifier);
    if (!image || !/^https?:\/\//i.test(image.url)) return;
    urls.add(image.url);
    replacements.push({ start: node.position!.start.offset!, end: node.position!.end.offset!,
      url: image.url, alt: node.alt ?? "", title: image.title });
  });
  const saved = new Map<string, string>();
  let bytesUsed = 0, failed = 0;
  const selected = [...urls].slice(0, 12);
  for (let start = 0; start < selected.length; start += 3) {
    await Promise.all(selected.slice(start, start + 3).map(async url => {
      try {
        const image = await fetchImage(url);
        const metadata = await sharp(image.bytes, { limitInputPixels: 40_000_000 }).metadata();
        const formatMap: Record<string, string> = { jpeg: "jpg", png: "png", webp: "webp", gif: "gif", avif: "avif" };
        const ext = formatMap[metadata.format ?? ""];
        if (!ext || bytesUsed + image.bytes.length > 24 * 1024 * 1024) throw new Error("图片格式或大小超出限制");
        bytesUsed += image.bytes.length;
        const rel = await store.writeBinaryUnique(`Work/raw/assets/${randomUUID()}.${ext}`, image.bytes);
        saved.set(url, rel);
      } catch { failed++; }
    }));
  }
  for (const ref of replacements.sort((a, b) => b.start - a.start)) {
    const rel = saved.get(ref.url);
    if (!rel) continue;
    const title = ref.title ? ` "${ref.title.replace(/["\n\r]/g, " ")}"` : "";
    const replacement = `![${ref.alt.replace(/[[\]\\]/g, "\\$&")}](<${rel}>${title})`;
    markdown = markdown.slice(0, ref.start) + replacement + markdown.slice(ref.end);
  }
  const skipped = urls.size - selected.length;
  if (failed || skipped) markdown += `\n\n> 导入提示：${failed + skipped} 张图片未能保存到本地（抓取失败、格式/大小限制或超过 12 张上限），保留原图链接；请结合原文核实，不能据此推断图中数据。\n`;
  return markdown;
}
