import { serveMarkdownImage } from "@/lib/vault/markdown-image";

export const runtime = "nodejs";

/**
 * 知识库阅读器的图片。按 Obsidian 的习惯解析：先按 vault 相对路径 / 笔记相对路径，
 * 再按文件名在整库里找——所以 Ignis 里粘贴到 vault 根目录的「Pasted image …png」
 * 和导入时归档到 Work/raw/assets/ 的附件都能显示。越界与符号链接外跳由
 * serveMarkdownImage 自己按 realpath 校验。
 */
export async function GET(request: Request) {
  const query = new URL(request.url).searchParams;
  const path = query.get("path") ?? "";
  if (!path) return Response.json({ error: "缺少图片路径" }, { status: 400 });
  const rel = query.get("rel") ?? "";
  if (rel && !/^Work\/(raw|wiki)\/[^\u0000-\u001f]+\.md$/.test(rel))
    return Response.json({ error: "无效的笔记路径" }, { status: 400 });
  try {
    return await serveMarkdownImage(request, rel);
  } catch {
    return Response.json({ error: "无法读取图片" }, { status: 500 });
  }
}
