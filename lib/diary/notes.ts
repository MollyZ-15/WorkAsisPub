import { fromMarkdown } from "mdast-util-from-markdown";

/**
 * 应用把目标随记写进「生活小记」的这个三级标题下（写入口见 lib/goals/journal.ts），
 * 标题之外的内容才是用户在日记里自己写的正文。
 */
export const AUTOMATIC_HEADING = "自动记录";

/** 只有应用会写的内容：元数据注释与 `^wa-note-` 块 ID。 */
const APP_MARKUP = /^(?:<!--[\s\S]*-->|\^wa-note-[a-zA-Z0-9-]+)$/;
const APP_COMMENT = /<!--\s*workasis:[\s\S]*?-->/g;
const APP_BLOCK_ID = /^[ \t]*\^wa-note-[a-zA-Z0-9-]+[ \t]*$/;

/**
 * 去掉应用写进原文的机器标记：元数据注释与独占一行的 `^wa-note-` 块 ID。
 * 原文里必须保留（编辑定位与同日排序都要用），只有需要展示文本时调用。
 */
export function stripAppMarkup(value: string): string {
  return value
    .replace(APP_COMMENT, "")
    .split("\n")
    .filter((line) => !APP_BLOCK_ID.test(line))
    .join("\n");
}

/** 去掉标题、应用标记与空白后是否还剩用户自己写的正文。 */
function hasOwnContent(markdown: string): boolean {
  return fromMarkdown(markdown).children.some((node) => {
    const position = node.position;
    if (node.type === "heading" || !position) return false;
    const source = markdown.slice(position.start.offset!, position.end.offset!).trim();
    return source !== "" && !APP_MARKUP.test(source);
  });
}

/**
 * 生活小记是否只有自动记录：正文里除了「### 自动记录」一节外没有用户自己写的
 * 内容（空模板骨架、元数据注释与块 ID 都不算）。
 */
export function onlyAutomaticNotes(notes: string): boolean {
  const children = fromMarkdown(notes).children;
  const index = children.findIndex(
    (node) =>
      node.type === "heading" &&
      node.depth === 3 &&
      node.children.length === 1 &&
      node.children[0].type === "text" &&
      node.children[0].value === AUTOMATIC_HEADING
  );
  if (index === -1) return false;
  const start = children[index].position?.start.offset ?? 0;
  const next = children.slice(index + 1).find((node) => node.type === "heading" && node.depth <= 3);
  return !hasOwnContent(notes.slice(0, start)) && !hasOwnContent(notes.slice(next?.position?.start.offset ?? notes.length));
}

/** 编辑器草稿要不要拿模板来垫：空日记与只写了自动记录的日子都要。 */
export function needsTemplateSeed(notes: string): boolean {
  return !notes.trim() || onlyAutomaticNotes(notes);
}

/**
 * 用户手写时的编辑器草稿：日记模板垫在最前，应用写入的内容原样留在后面。
 * 模板只在「这天除了自动记录什么都没写」且「内容里还没有模板」时补，
 * 免得老文件（模板 + 自动记录）或已经带正文的日子被叠上一份。
 */
export function handwrittenDraft(notes: string, template: string): string {
  if (!notes.trim()) return template;
  const body = template.trim();
  return body && onlyAutomaticNotes(notes) && !notes.includes(body)
    ? `${body}\n\n${notes}`
    : notes;
}
