import { readFile, realpath, stat } from "node:fs/promises";
import path from "node:path";
import { vaultPath } from "@/lib/env";
import { VaultStore } from "@/lib/vault/store";
import { type UniverCell, type UniverCellStyle, type UniverColumn, type UniverEmbedRef, type UniverRow, type UniverTable } from "@/lib/markdown/univer-embed";

export { parseUniverEmbed, UNIVER_FILE_PATTERN } from "@/lib/markdown/univer-embed";
export type { UniverCell, UniverCellStyle, UniverColumn, UniverEmbedRef, UniverRow, UniverTable } from "@/lib/markdown/univer-embed";

/** 与图片/附件读取一致的上限，避免异常文件拖垮解析。 */
const MAX_BYTES = 12 * 1024 * 1024;

export class UniverSheetError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "UniverSheetError";
  }
}

type Nullable<T> = T | null | undefined;
type WorkbookStyle = {
  n?: { pattern?: string };
  bl?: number;
  it?: number;
  st?: { s?: number };
  ul?: { s?: number };
  cl?: { rgb?: string };
  bg?: { rgb?: string };
  fs?: number;
  ff?: string;
  ht?: number;
};
type CellData = {
  v?: unknown;
  t?: number;
  s?: string | WorkbookStyle;
  p?: { body?: { dataStream?: string } };
};
type MergeRange = { startRow: number; startColumn: number; endRow: number; endColumn: number };
type WorksheetData = {
  id?: string;
  name?: string;
  cellData?: Record<string, Record<string, CellData | null> | null>;
  mergeData?: MergeRange[];
  colData?: Record<string, { w?: number; hd?: unknown } | null>;
  rowData?: Record<string, { h?: number; hd?: unknown } | null>;
  rowCount?: number;
  columnCount?: number;
  defaultRowHeight?: number;
  defaultColumnWidth?: number;
};
type WorkbookData = {
  id?: string;
  name?: string;
  sheetOrder?: string[];
  sheets?: Record<string, WorksheetData | undefined>;
  styles?: Record<string, WorkbookStyle | undefined>;
  resources?: { name?: string; data?: string }[];
};

const truthy = (flag: unknown) => flag === true || flag === 1 || flag === "1";

function asWorkbook(raw: unknown): WorkbookData {
  const data = typeof raw === "string" ? (JSON.parse(raw) as WorkbookData) : (raw as WorkbookData);
  if (!data || typeof data !== "object" || !data.sheets || typeof data.sheets !== "object") {
    throw new UniverSheetError(422, "不是有效的 Univer 工作簿数据");
  }
  return data;
}

/**
 * Sheet Plus 的 `.univer` 文件是 Markdown：工作簿 JSON 放在名为 `sheet`
 * 的代码块（也容忍不带类型标记的首个代码块），其余内容（outgoingLinks 等）忽略。
 */
export function extractWorkbook(markdown: string): WorkbookData {
  const blockRegex = /```([^\n]*)\r?\n([\s\S]*?)\r?\n[ \t]*```(?=\r?\n|$)/g;
  let firstUntyped: unknown;
  let hasFirstUntyped = false;
  for (const match of markdown.matchAll(blockRegex)) {
    const blockType = match[1].trim();
    if (blockType === "sheet") return asWorkbook(match[2]);
    if (!blockType && !hasFirstUntyped) {
      hasFirstUntyped = true;
      try {
        firstUntyped = JSON.parse(match[2]);
      } catch {
        // 不是 JSON 的首块（例如普通笔记里的代码示例），继续找 sheet 块。
      }
    }
  }
  if (hasFirstUntyped) return asWorkbook(firstUntyped);
  throw new UniverSheetError(422, "文件中没有 Univer 工作簿数据");
}

function pickSheet(workbook: WorkbookData, name?: string): WorksheetData {
  const sheets = workbook.sheets ?? {};
  if (name) {
    const sheet = Object.values(sheets).find((entry) => entry?.name === name || entry?.id === name);
    if (!sheet) throw new UniverSheetError(404, `工作表不存在:${name}`);
    return sheet;
  }
  const ordered = (workbook.sheetOrder ?? []).map((id) => sheets[id]).find(Boolean);
  const sheet = ordered ?? Object.values(sheets).find(Boolean);
  if (!sheet) throw new UniverSheetError(422, "工作簿中没有工作表");
  return sheet;
}

function normalizeColor(rgb: string | undefined): string | undefined {
  if (!rgb) return undefined;
  // Sheet Plus 快照的颜色可能是 #rgb/#rrggbb,也可能是 rgb(r,g,b)/rgba(...) 文本。
  const css = /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})/.exec(rgb.trim());
  if (css) {
    const channel = (text: string) => Math.min(255, Number(text)).toString(16).padStart(2, "0");
    return `#${channel(css[1])}${channel(css[2])}${channel(css[3])}`;
  }
  const hex = rgb.startsWith("#") ? rgb.slice(1) : rgb;
  if (/^[0-9a-fA-F]{6}$/.test(hex)) return `#${hex.toLowerCase()}`;
  if (/^[0-9a-fA-F]{3}$/.test(hex)) return `#${hex.toLowerCase()}`;
  return undefined;
}

function formatNumber(value: number, pattern?: string): string {
  if (pattern) {
    const upper = pattern.toUpperCase();
    // 快照常见场景:日期/时间序列值。避开 numfmt 依赖,覆盖 Excel 序列号。
    const dateToken = /(^|[^\\A-Za-z])[YMDHS]+/.test(upper.replace(/"[^"]*"/g, "").replace(/\[[^\]]*\]/g, ""));
    if (dateToken && value > 0 && value < 2958466) {
      const epoch = Date.UTC(1899, 11, 30);
      const time = epoch + Math.round(value * 86400000);
      const date = new Date(time);
      const pad = (n: number, length = 2) => String(n).padStart(length, "0");
      const hasTime = /[Hh]/.test(upper.replace(/\[[^\]]*\]/g, ""));
      const day = `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
      return hasTime
        ? `${day} ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}`
        : day;
    }
    if (pattern.includes("%")) {
      const decimals = /\.(0+)/.exec(pattern)?.[1].length ?? 0;
      return `${(value * 100).toFixed(decimals)}%`;
    }
  }
  // 工作表按 15 位有效数字显示,避免 2696.7999999999997 这类浮点尾巴。
  return String(Number(value.toPrecision(15)));
}

function richText(cell: CellData): string {
  const stream = cell.p?.body?.dataStream;
  if (typeof stream !== "string") return "";
  return stream.replace(/\r/g, "").replace(/\n+$/, "");
}

function cellText(cell: CellData, workbook: WorkbookData): string {
  const style = typeof cell.s === "string" ? workbook.styles?.[cell.s] : cell.s;
  const value = cell.v;
  if (value === undefined || value === null || value === "") {
    // 公式有缓存结果时 v 就是结果;没有 v 的富文本单元格回退到 dataStream。
    return richText(cell);
  }
  if (cell.t === 4 /* BOOLEAN */ || typeof value === "boolean") {
    return value === true || value === 1 || value === "1" || String(value).toUpperCase() === "TRUE"
      ? "TRUE"
      : "FALSE";
  }
  if (typeof value === "number") return formatNumber(value, style?.n?.pattern);
  return String(value);
}

function cellStyle(cell: CellData, workbook: WorkbookData): UniverCellStyle | undefined {
  const style = typeof cell.s === "string" ? workbook.styles?.[cell.s] : cell.s;
  if (!style) return undefined;
  const result: UniverCellStyle = {};
  if (truthy(style.bl)) result.bold = true;
  if (truthy(style.it)) result.italic = true;
  if (truthy(style.st?.s)) result.strike = true;
  if (truthy(style.ul?.s)) result.underline = true;
  const color = normalizeColor(style.cl?.rgb);
  if (color) result.color = color;
  const background = normalizeColor(style.bg?.rgb);
  if (background) result.background = background;
  if (typeof style.fs === "number" && style.fs > 0) result.fontSize = style.fs;
  if (style.ff) result.fontFamily = style.ff;
  if (style.ht === 2) result.align = "center";
  else if (style.ht === 3) result.align = "right";
  return Object.keys(result).length ? result : undefined;
}

function numericKeys(map: Record<string, unknown> | undefined): number[] {
  return Object.keys(map ?? {}).map(Number).filter(Number.isInteger);
}

function buildTable(workbook: WorkbookData, ref: UniverEmbedRef, noteRel: string): UniverTable {
  const sheet = pickSheet(workbook, ref.sheet);
  const lastCellRow = Math.max(-1, ...numericKeys(sheet.cellData as Record<string, unknown> | undefined));
  const lastMergeRow = Math.max(-1, ...(sheet.mergeData ?? []).map((merge) => merge.endRow));
  const lastMergeCol = Math.max(-1, ...(sheet.mergeData ?? []).map((merge) => merge.endColumn));
  const lastCellCol = Math.max(
    -1,
    ...Object.values(sheet.cellData ?? {}).flatMap((row) => numericKeys(row as Record<string, unknown> | undefined)),
  );

  const startRow = ref.range?.startRow ?? 0;
  const startCol = ref.range?.startCol ?? 0;
  const endRow = ref.range?.endRow ?? Math.max(sheet.rowCount ?? 0, lastCellRow + 1, lastMergeRow + 1, 1) - 1;
  const endCol = ref.range?.endCol ?? Math.max(sheet.columnCount ?? 0, lastCellCol + 1, lastMergeCol + 1, 1) - 1;
  if (endRow < startRow || endCol < startCol) {
    throw new UniverSheetError(400, "无效的单元格范围");
  }

  const rows: UniverRow[] = [];
  for (let row = startRow; row <= endRow; row++) {
    const data = sheet.rowData?.[String(row)];
    rows.push({ height: data?.h, hidden: truthy(data?.hd) });
  }
  const columns: UniverColumn[] = [];
  for (let col = startCol; col <= endCol; col++) {
    const data = sheet.colData?.[String(col)];
    columns.push({ width: data?.w, hidden: truthy(data?.hd) });
  }

  const cells: (UniverCell | null)[][] = rows.map(() => columns.map(() => null));
  for (let row = startRow; row <= endRow; row++) {
    const record = sheet.cellData?.[String(row)];
    for (let col = startCol; col <= endCol; col++) {
      const cell = record?.[String(col)];
      if (!cell) {
        cells[row - startRow][col - startCol] = { text: "" };
        continue;
      }
      cells[row - startRow][col - startCol] = {
        text: cellText(cell, workbook),
        style: cellStyle(cell, workbook),
      };
    }
  }

  for (const merge of sheet.mergeData ?? []) {
    const { startRow: r1, startColumn: c1, endRow: r2, endColumn: c2 } = merge;
    if (r1 < startRow || c1 < startCol || r2 > endRow || c2 > endCol) {
      // 与渲染范围相交但起点在范围外的合并(或半切的合并)无法表达,整体跳过;
      // 起/终点都在范围内的合并保持完整渲染。
      continue;
    }
    const anchor = cells[r1 - startRow][c1 - startCol];
    if (!anchor) continue;
    anchor.rowSpan = r2 - r1 + 1;
    anchor.colSpan = c2 - c1 + 1;
    for (let row = r1; row <= r2; row++) {
      for (let col = c1; col <= c2; col++) {
        if (row === r1 && col === c1) continue;
        cells[row - startRow][col - startCol] = null;
      }
    }
  }

  return {
    file: ref.file,
    sheet: sheet.name ?? ref.sheet,
    startRow,
    startCol,
    rows,
    columns,
    cells,
  };
}

async function locateUniverFile(root: string, reference: string, noteRel: string): Promise<string> {
  const inside = (file: string) => file === root || file.startsWith(root + path.sep);
  // Sheet Plus 在 Obsidian 里以 `名字.univer.md` 存盘(双后缀,Obsidian 只认 .md),
  // 而嵌入语法省略 `.md`:`![[名字.univer#Sheet1]]`。两个候选名都要尝试。
  const references = [...new Set(
    /\.univer$/i.test(reference) ? [reference, `${reference}.md`] : [reference],
  )];
  const candidates = references.flatMap((rel) => [
    path.resolve(root, rel),
    path.resolve(root, path.dirname(noteRel), rel),
  ]);
  for (const candidate of new Set(candidates)) {
    if (!inside(candidate)) throw new UniverSheetError(403, "文件路径越界");
    try {
      const source = await realpath(candidate);
      if (!inside(source)) throw new UniverSheetError(403, "文件路径越界");
      if ((await stat(source)).isFile()) return source;
    } catch (err) {
      if (err instanceof UniverSheetError) throw err;
      if (!["ENOENT", "ENOTDIR"].includes((err as NodeJS.ErrnoException).code ?? "")) throw err;
    }
  }
  if (!reference.includes("/")) {
    const files = await new VaultStore(root).listFiles(".");
    const matches = files.filter((file) => references.includes(path.basename(file)));
    if (matches.length > 1) throw new UniverSheetError(409, "表格文件名不唯一");
    if (matches.length === 1) {
      const source = await realpath(path.resolve(root, matches[0]));
      if (!inside(source)) throw new UniverSheetError(403, "文件路径越界");
      return source;
    }
  }
  throw new UniverSheetError(404, "找不到表格文件");
}

export async function readUniverTable(ref: UniverEmbedRef, noteRel: string): Promise<UniverTable> {
  if (/^[a-z][a-z\d+.-]*:/i.test(ref.file) ||
      path.posix.isAbsolute(ref.file) || path.win32.isAbsolute(ref.file) ||
      /[\\\x00-\x1f\x7f-\x9f]/.test(ref.file)) {
    throw new UniverSheetError(400, "无效的文件路径");
  }
  const root = await realpath(vaultPath());
  const source = await locateUniverFile(root, ref.file, noteRel);
  const size = (await stat(source)).size;
  if (size > MAX_BYTES) throw new UniverSheetError(413, "表格文件过大");
  let markdown: string;
  try {
    markdown = await readFile(source, "utf8");
  } catch {
    throw new UniverSheetError(500, "无法读取表格文件");
  }
  let workbook: WorkbookData;
  try {
    workbook = extractWorkbook(markdown);
  } catch (err) {
    if (err instanceof UniverSheetError) throw err;
    throw new UniverSheetError(422, "表格数据解析失败");
  }
  return buildTable(workbook, ref, noteRel);
}
