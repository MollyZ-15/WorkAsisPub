import { fromMarkdown } from "mdast-util-from-markdown";
import type { RootContent } from "mdast";

export interface Measurement { name: string; value: number; unit: string }
export interface JournalLink { start: number; end: number; target: string }
export interface JournalBlock {
  start: number; end: number; snapshot: string; excerpt: string;
  blockId?: string; targets: string[]; links: JournalLink[];
  measurements: Measurement[]; simpleList: boolean;
}

const decimal = /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/;

export function validateMeasurements(input: unknown): Measurement[] {
  if (!Array.isArray(input) || input.length > 30) throw new Error("数值列表无效");
  const seen = new Set<string>();
  return input.map(item => {
    if (!item || typeof item.name !== "string" || typeof item.unit !== "string" ||
      typeof item.value !== "number" || !Number.isFinite(item.value) || !decimal.test(String(item.value)) ||
      !item.name.trim() || /[\r\n]|::/.test(item.name) || /[\r\n]/.test(item.unit) ||
      /[\[\]`<>\\]/.test(item.name + item.unit)) throw new Error("请输入有效名称、有限十进制数值和单位");
    const value = { name: item.name.trim(), value: item.value, unit: item.unit.trim() };
    if (/^(?:#{1,6}(?:\s|$)|[-+*]\s|\d+[.)]\s)/.test(value.name)) throw new Error("数值名称不能以 Markdown 标题或列表标记开头");
    const key = JSON.stringify([value.name, value.unit]);
    if (seen.has(key)) throw new Error("同一条随记不能重复名称与单位");
    seen.add(key);
    return value;
  });
}

export function resolveJournalLink(link: string, files: readonly string[]): string | undefined {
  const file = link.split("|")[0].split("#")[0].replace(/\.md$/, "");
  if (!file || file.startsWith("/") || file.includes("\\") || file.split("/").some(p => p === ".." || p === ".")) return;
  const matches = files.filter(rel => file.includes("/")
    ? rel === `${file}.md`
    : rel.slice(rel.lastIndexOf("/") + 1) === `${file}.md`);
  return matches.length === 1 ? matches[0] : undefined;
}

/** Source offsets always refer to the original bytes, including frontmatter. */
export function parseJournal(raw: string, files: readonly string[]): JournalBlock[] {
  const frontmatter = /^(?:\uFEFF)?---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/.exec(raw)?.[0] ?? "";
  const markdown = frontmatter.replace(/[^\r\n]/g, " ") + raw.slice(frontmatter.length);
  const tree = fromMarkdown(markdown);
  const result: JournalBlock[] = [];
  const block = (node: RootContent) => {
    const start = node.position!.start.offset!;
    const end = node.position!.end.offset!;
    const snapshot = raw.slice(start, end);
    const links: JournalLink[] = [];
    const excluded: Array<[number, number]> = [];
    let nested = false;
    const collect = (child: RootContent) => {
      const a = child.position!.start.offset!, b = child.position!.end.offset!;
      if (child.type === "list") { nested = true; excluded.push([a, b]); return; }
      if (["code", "inlineCode", "html", "heading", "image", "link", "imageReference", "linkReference"].includes(child.type)) {
        excluded.push([a, b]); return;
      }
      if (child.type === "text") {
        const text = raw.slice(a, b);
        for (const m of text.matchAll(/\[\[([^\]\r\n]+)\]\]/g)) {
          const offset = a + m.index;
          let slashes = 0;
          for (let i = offset - 1; raw[i] === "\\"; i--) slashes++;
          if (slashes % 2 || raw[offset - 1] === "!") continue;
          const target = resolveJournalLink(m[1], files);
          if (target) links.push({ start: offset, end: offset + m[0].length, target });
        }
      }
      if ("children" in child) for (const c of child.children) collect(c as RootContent);
    };
    collect(node);
    if (!links.length && !/(?:^|\n)[ \t]*\^wa-note-[a-zA-Z0-9-]+[ \t]*(?=\r?\n|$)/.test(snapshot)) return;
    // GFM tables are paragraphs in CommonMark; exclude the complete table block.
    if (node.type === "paragraph" && /^\s*\|?\s*:?-{3,}.*\|/m.test(snapshot)) return;
    let excerpt = snapshot;
    for (const [a, b] of excluded.sort((a, b) => b[0] - a[0])) excerpt = excerpt.slice(0, a - start) + " ".repeat(b - a) + excerpt.slice(b - start);
    const candidates: Measurement[] = [];
    let lineOffset = start;
    for (const line of snapshot.split("\n")) {
      const lineStart = lineOffset;
      lineOffset += line.length + 1;
      if (excluded.some(([a, b]) => a < lineOffset && b > lineStart)) continue;
      const m = /^\s*(?:[-+*] )?([^\r\n]+?)::\s*([+-]?(?:\d+(?:\.\d+)?|\.\d+))(?:[ \t]+([^\r\n]*))?\s*$/.exec(line);
      if (!m) continue;
      try { candidates.push(...validateMeasurements([{ name: m[1], value: Number(m[2]), unit: m[3] ?? "" }])); } catch { /* Invalid handwritten fields stay in the excerpt, not the series. */ }
    }
    const measurements = candidates.filter(m => candidates.filter(n => n.name === m.name && n.unit === m.unit).length === 1);
    const ids = [...excerpt.matchAll(/(?:^|\n)[ \t]*\^([a-zA-Z0-9-]+)[ \t]*(?=\r?\n|$)/g)];
    result.push({ start, end, snapshot, excerpt: excerpt.trim(), links, targets: [...new Set(links.map(l => l.target))],
      ...(ids.length === 1 ? { blockId: ids[0][1] } : {}), measurements, simpleList: node.type === "listItem" && !nested });
  };
  const visit = (node: RootContent, inItem = false) => {
    if (node.type === "listItem") block(node);
    else if (node.type === "paragraph" && !inItem) block(node);
    if ("children" in node && !["heading", "html", "code"].includes(node.type)) {
      for (const child of node.children) visit(child as RootContent, inItem || node.type === "listItem");
    }
  };
  for (const node of tree.children) visit(node);
  return result.sort((a, b) => a.start - b.start);
}
