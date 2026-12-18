import { parseFrontmatter } from "@/lib/vault/frontmatter";
import type { Region } from "./types";

/**
 * 旅行足迹的地区 md 文件格式(纯函数,不碰文件系统):
 *
 *   ---
 *   regionId: CHN-1820
 *   country: CHN
 *   ---
 *
 *   (首个 ## 之前为自由文本,解析忽略,写回时原文保留)
 *
 *   ## 2026-08-12 <!-- id:9f3a… -->
 *
 *   回忆正文,到下一个 ## 标题或文件尾为止。
 *
 *   ## 未记日期 <!-- id:71bc… -->
 *
 * 一个 `## 日期` 段 = 一次到访;日期为 `YYYY-MM-DD` 或 `未记日期`。
 * 解析器只认领 frontmatter 与日期段,其余内容(图片、链接、三级标题、
 * 非日期二级标题)一律视为用户自由内容,所有写操作保持原样。
 */

export interface MdVisit {
  id: string;
  /** YYYY-MM-DD,未记日期为 "" */
  date: string;
  note: string;
}

export interface ParsedVisit extends MdVisit {
  /** 尚未修补 id 的手写段落为 "" */
  start: number;
  /** 段在原文中的字符区间 [start, end),供删除定位 */
  end: number;
}

export interface ParsedRegionMd {
  regionId: string;
  country: string;
  visits: ParsedVisit[];
}

const DATE_HEADING = /^## (\d{4}-\d{2}-\d{2}|未记日期)(?: <!-- id:([\w-]+) -->)? *$/;
const ANY_H2 = /^## /;

/** 解析地区 md;frontmatter 损坏或缺 regionId/country 时返回 null(跳过该文件)。 */
export function parseRegionMd(raw: string): ParsedRegionMd | null {
  let data: Record<string, unknown>;
  let body: string;
  try {
    ({ data, body } = parseFrontmatter(raw));
  } catch {
    return null;
  }
  const regionId = typeof data.regionId === "string" ? data.regionId : "";
  const country = typeof data.country === "string" ? data.country : "";
  if (!regionId || !country) return null;
  const base = raw.length - body.length;
  const headings: { offset: number; line: string }[] = [];
  let offset = base;
  for (const line of body.split("\n")) {
    if (ANY_H2.test(line)) headings.push({ offset, line });
    offset += line.length + 1;
  }
  const visits: ParsedVisit[] = [];
  for (let i = 0; i < headings.length; i++) {
    const h = headings[i];
    const m = DATE_HEADING.exec(h.line);
    if (!m) continue;
    const end = i + 1 < headings.length ? headings[i + 1].offset : raw.length;
    const note = raw
      .slice(h.offset + h.line.length + 1, end)
      .replace(/^\n+/, "")
      .replace(/\n+$/, "");
    visits.push({
      id: m[2] ?? "",
      date: m[1] === "未记日期" ? "" : m[1],
      note,
      start: h.offset,
      end,
    });
  }
  return { regionId, country, visits };
}

/** 新地区文件骨架(仅 frontmatter)。 */
export function newRegionMd(region: Region): string {
  return `---\nregionId: ${region.id}\ncountry: ${region.country}\n---\n`;
}

/** 追加一次到访;id 已存在时原样返回(幂等,供崩溃重试)。文件损坏时抛错,fail-closed。 */
export function addVisitMd(raw: string, visit: MdVisit): string {
  const parsed = parseRegionMd(raw);
  if (!parsed) throw new Error("Travel data is damaged; restore the vault file before editing");
  if (parsed.visits.some((v) => v.id === visit.id)) return raw;
  const heading = `## ${visit.date || "未记日期"} <!-- id:${visit.id} -->`;
  const note = visit.note.trim();
  const section = note ? `${heading}\n\n${note}\n` : `${heading}\n`;
  const head = raw.replace(/\n+$/, "");
  return head ? `${head}\n\n${section}` : section;
}

/** 按 id 删除一次到访;未找到返回 null。删除后在切口处收敛多余空行。 */
export function removeVisitMd(raw: string, id: string): string | null {
  const parsed = parseRegionMd(raw);
  const visit = parsed?.visits.find((v) => v.id === id);
  if (!parsed || !visit) return null;
  const left = raw.slice(0, visit.start).replace(/\n{2,}$/, "\n");
  const right = raw.slice(visit.end).replace(/^\n{2,}/, "\n");
  // 切口两侧都有内容时保留一个空行分隔,避免段落粘连
  return left && right ? `${left}\n${right}` : left + right;
}

/**
 * 给没有 id 注释的日期段(用户手写)补 id,只改标题行,其余一字不动。
 * genId 按段落出现顺序依次取用。
 */
export function repairVisitIds(
  raw: string,
  genId: () => string,
): { text: string; changed: boolean } {
  let changed = false;
  const text = raw
    .split("\n")
    .map((line) => {
      const m = /^## (\d{4}-\d{2}-\d{2}|未记日期) *$/.exec(line);
      if (!m) return line;
      changed = true;
      return `## ${m[1]} <!-- id:${genId()} -->`;
    })
    .join("\n");
  return { text, changed };
}
