import { isValidDate } from "@/lib/date";
import { relForReviewId } from "@/lib/review/data";
import { dailyRel } from "@/lib/vault/daily";
import { isDomain } from "@/lib/mode";
import { UniverSheetError, parseUniverEmbed, readUniverTable } from "@/lib/vault/univer-sheet";

export const runtime = "nodejs";

const headers = {
  "Cache-Control": "private, no-cache, no-store, max-age=0",
  "X-Content-Type-Options": "nosniff",
};

function error(status: number, message: string) {
  return Response.json({ error: message }, { status, headers });
}

/**
 * Sheet Plus(.univer)表格的只读预览数据。
 * 与图片路由一致按笔记上下文解析路径:日记 / 复盘 / 知识页各自给出笔记位置,
 * 表格引用按 vault 相对 → 笔记相对 → 全库唯一 basename 的顺序解析。
 */
export async function GET(request: Request) {
  const query = new URL(request.url).searchParams;
  const embed = query.get("path") ?? "";
  const ref = parseUniverEmbed(embed);
  if (!ref) return error(400, "无效的表格引用");

  let noteRel = "";
  if (query.has("date")) {
    const date = query.get("date") ?? "";
    if (!isValidDate(date)) return error(400, "无效的日记日期");
    noteRel = dailyRel(date);
  } else if (query.has("id")) {
    const id = query.get("id") ?? "";
    const domain = query.get("domain") ?? "";
    if (!/^[A-Za-z0-9._-]+$/.test(id) || !isDomain(domain)) return error(400, "无效的复盘标识");
    noteRel = relForReviewId(id, domain);
  } else if (query.has("rel")) {
    const rel = query.get("rel") ?? "";
    // 任意 vault 内 Markdown 笔记都可作为路径解析上下文(知识页 / 随想等);
    // 穿越与越界由 locateUniverFile 对解析结果的 vault 内校验兜底。
    if (/^[/\\]|\.\.(?:[/\\]|$)|[\x00-\x1f\x7f]/.test(rel) || !rel.endsWith(".md")) {
      return error(400, "无效的笔记路径");
    }
    noteRel = rel;
  }

  try {
    const table = await readUniverTable(ref, noteRel);
    return Response.json(table, { headers });
  } catch (err) {
    if (err instanceof UniverSheetError) return error(err.status, err.message);
    return error(500, "无法读取表格");
  }
}
