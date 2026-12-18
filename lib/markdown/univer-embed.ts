/** Sheet Plus(.univer)嵌入语法解析,纯函数,客户端/服务端共用。 */

export const UNIVER_FILE_PATTERN = /\.univer(?:\.md)?$/i;

export type UniverEmbedRef = {
  file: string;
  sheet?: string;
  range?: { startRow: number; startCol: number; endRow: number; endCol: number };
};

function parseColumn(letters: string): number | null {
  let col = 0;
  for (const ch of letters) col = col * 26 + ch.charCodeAt(0) - 64;
  return col > 0 ? col - 1 : null;
}

function parseA1(ref: string): { row: number; col: number } | null {
  const match = /^([A-Za-z]{1,3})([1-9]\d{0,6})$/.exec(ref.trim());
  if (!match) return null;
  const col = parseColumn(match[1].toUpperCase());
  if (col === null) return null;
  return { row: Number(match[2]) - 1, col };
}

/**
 * 解析 Sheet Plus 嵌入语法主体(`![[...]]` 括号内的部分):
 * `路径/文件名.univer#Sheet1|A1:K8`。工作表名可含 `:`(如 `Sheet:1`),
 * 因此范围只在 `|` 之后解析;A1 引用只允许纯列字母+行号,不会与工作表名混淆。
 */
export function parseUniverEmbed(target: string): UniverEmbedRef | null {
  const [fileAndSheet, ...rangeParts] = target.split("|");
  if (rangeParts.length > 1) return null;
  const hashIndex = fileAndSheet.indexOf("#");
  const file = (hashIndex >= 0 ? fileAndSheet.slice(0, hashIndex) : fileAndSheet).trim();
  if (!file || !UNIVER_FILE_PATTERN.test(file)) return null;
  const ref: UniverEmbedRef = { file };
  if (hashIndex >= 0) {
    const sheet = fileAndSheet.slice(hashIndex + 1).trim();
    if (sheet) ref.sheet = sheet;
  }
  const rangeText = rangeParts[0]?.trim();
  if (rangeText) {
    const match = /^([A-Za-z]{1,3}[1-9]\d{0,6})(?::([A-Za-z]{1,3}[1-9]\d{0,6}))?$/.exec(rangeText);
    if (!match) return null;
    const start = parseA1(match[1]);
    const end = match[2] ? parseA1(match[2]) : start;
    if (!start || !end) return null;
    ref.range = {
      startRow: Math.min(start.row, end.row),
      startCol: Math.min(start.col, end.col),
      endRow: Math.max(start.row, end.row),
      endCol: Math.max(start.col, end.col),
    };
  }
  return ref;
}

/** 表格 JSON 的客户端形状,与 lib/vault/univer-sheet.ts 的服务端产出一致。 */
export type UniverCellStyle = {
  bold?: boolean;
  italic?: boolean;
  strike?: boolean;
  underline?: boolean;
  color?: string;
  background?: string;
  fontSize?: number;
  fontFamily?: string;
  align?: "left" | "center" | "right";
};

export type UniverCell = {
  text: string;
  style?: UniverCellStyle;
  rowSpan?: number;
  colSpan?: number;
};

export type UniverColumn = { width?: number; hidden?: boolean };
export type UniverRow = { height?: number; hidden?: boolean };

export type UniverTable = {
  file: string;
  sheet?: string;
  startRow: number;
  startCol: number;
  rows: UniverRow[];
  columns: UniverColumn[];
  cells: (UniverCell | null)[][];
};
