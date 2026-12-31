import { createElement, type ReactNode } from "react";
import type { RootContent, TableRow } from "mdast";
import { stripAppMarkup } from "@/lib/diary/notes";
import type { Domain } from "@/lib/mode";
import { parseKnowledgeMarkdown } from "@/lib/work/learning/markdown";
import { parseEditableTables } from "@/lib/markdown/structural-tables/parser";
import { parseUniverEmbed } from "@/lib/markdown/univer-embed";
import UniverEmbed from "@/components/vault/UniverEmbed";

/** 去掉应用标记后什么都不剩的块不再输出，避免留下空段落或空项目符号。 */
function blank(children: ReactNode[]): boolean {
  return children.every((child) => child === null || child === undefined || (typeof child === "string" && child.trim() === ""));
}

export default function ReviewMarkdown({ content, reviewId, diaryDate, knowledgeRel, noteRel, domain = "life", preserveSoftBreaks = false }: { preserveSoftBreaks?: boolean; content: string; reviewId?: string; diaryDate?: string; knowledgeRel?: string; noteRel?: string; domain?: Domain }) {
  // Keep authored soft newlines in writing archives without changing other Markdown surfaces.
  const textStyle = preserveSoftBreaks ? { whiteSpace: "pre-wrap" as const } : undefined;
  const tree = parseKnowledgeMarkdown(content);
  const headings = new Map<string, number>();
  const definitions = new Map(tree.children.flatMap((node) =>
    node.type === "definition" ? [[node.identifier, node] as const] : [],
  ));

  function image(url: string, alt: string, key: string | number, title?: string | null, width?: number, height?: number): ReactNode {
    let src: string;
    if (/^https?:\/\//i.test(url)) {
      src = url;
    } else {
      if ((!reviewId && !diaryDate && !knowledgeRel) || /^(?:[a-z][a-z\d+.-]*:|\/)|[\\\u0000-\u001f\u007f]/i.test(url)) return alt;
      src = knowledgeRel
        ? `/api/work/learning/image?${new URLSearchParams({ path: url, rel: knowledgeRel })}`
        : diaryDate
        ? `/api/diary/image?${new URLSearchParams({ date: diaryDate, path: url })}`
        : `/api/review/image?${new URLSearchParams({ id: reviewId!, path: url, domain })}`;
    }
    return <img key={key} src={src} alt={alt} title={title ?? undefined}
      loading="lazy" decoding="async" referrerPolicy="no-referrer" width={width} height={height}
      className="my-2 inline-block h-auto max-w-full rounded-lg object-contain" />;
  }

  function render(node: RootContent, key: number): ReactNode {
    const children = "children" in node ? node.children.map(render) : null;
    switch (node.type) {
      case "text": {
        const value = stripAppMarkup(node.value);
        const source = content.slice(node.position?.start.offset, node.position?.end.offset);
        const parts: ReactNode[] = [];
        let end = 0;
        for (const match of value.matchAll(/!\[\[([^\]\n]+)\]\]/g)) {
          // Escaped embeds and code remain literal Markdown.
          if (!source.includes(match[0]) || source.includes(`\\${match[0]}`)) continue;
          if (parseUniverEmbed(match[1])) {
            parts.push(value.slice(end, match.index));
            parts.push(<UniverEmbed key={`${key}-${match.index}`} embed={match[1]}
              context={{ reviewId, diaryDate, knowledgeRel, noteRel, domain }} />);
            end = match.index + match[0].length;
            continue;
          }
          const [url, size] = match[1].split("|");
          if (!/\.(?:jpe?g|png|gif|webp|avif|bmp|heic|heif)$/i.test(url)) continue;
          const dimensions = size?.match(/^([1-9]\d{0,3})(?:x([1-9]\d{0,3}))?$/);
          parts.push(value.slice(end, match.index));
          parts.push(image(url, url.split("/").at(-1) ?? url, `${key}-${match.index}`, undefined,
            dimensions ? Number(dimensions[1]) : undefined, dimensions?.[2] ? Number(dimensions[2]) : undefined));
          end = match.index + match[0].length;
        }
        return end ? [...parts, value.slice(end)] : value;
      }
      case "heading": {
        const title = (parts: typeof node.children): string => parts.map(n => "value" in n ? n.value : "children" in n ? title(n.children) : "").join("");
        const name = title(node.children), count = headings.get(name) ?? 0;
        headings.set(name, count + 1);
        return createElement(`h${node.depth}`, { key, ...(knowledgeRel ? { id: count ? `${name}-${count}` : name } : {}) }, children);
      }
      case "paragraph": return blank(children ?? []) ? null : <p key={key} style={textStyle}>{children}</p>;
      case "strong": return <strong key={key}>{children}</strong>;
      case "emphasis": return <em key={key}>{children}</em>;
      case "blockquote": return <blockquote key={key}>{children}</blockquote>;
      case "list": return blank(children ?? []) ? null : node.ordered
        ? <ol key={key} start={node.start ?? undefined}>{children}</ol>
        : <ul key={key}>{children}</ul>;
      case "listItem": return blank(children ?? []) ? null : <li key={key} style={textStyle}>{children}</li>;
      case "inlineCode": return <code key={key}>{node.value}</code>;
      case "code": return <pre key={key} data-language={node.lang ?? undefined}><code className={node.lang ? `language-${node.lang}` : undefined}>{node.value}</code></pre>;
      case "table": {
        const source = content.slice(node.position?.start.offset, node.position?.end.offset);
        const parsed = parseEditableTables(source).tables[0];
        const geometry = parsed?.valid ? parsed : undefined;
        const renderRow = (row: TableRow, rowIndex: number, CellTag: "th" | "td") => {
          return row.children.flatMap((cell, columnIndex) => {
            const span = geometry?.rows[rowIndex]?.cells[columnIndex];
            if (span?.covered) return [];
            return [createElement(CellTag, {
              key: columnIndex,
              rowSpan: span?.rowSpan,
              colSpan: span?.columnSpan,
              className: `border border-[var(--border)] px-3 py-2${CellTag === "th" ? " bg-[var(--muted)]" : ""}`,
              style: { textAlign: node.align?.[columnIndex] ?? undefined },
            }, cell.children.map(render))];
          });
        };
        return <div key={key} className="overflow-x-auto"><table className="w-full border-collapse text-left">
          <thead><tr>{renderRow(node.children[0], 0, "th")}</tr></thead>
          <tbody>{node.children.slice(1).map((row, i) => <tr key={i}>{renderRow(row, i + 1, "td")}</tr>)}</tbody>
        </table></div>;
      }
      case "break": return <br key={key} />;
      case "thematicBreak": return <hr key={key} />;
      case "link":
      case "linkReference": {
        const link = node.type === "link" ? node : definitions.get(node.identifier);
        // Only allow web/email and relative links, never executable URL schemes.
        const safe = link && !/[\u0000-\u0020\u007f]/.test(link.url)
          && (!/^[^/?#]*:/.test(link.url) || /^(https?:|mailto:)/i.test(link.url));
        return safe ? <a key={key} href={link.url} title={link.title ?? undefined}>{children}</a> : children;
      }
      case "image":
      case "imageReference": {
        const target = node.type === "image" ? node : definitions.get(node.identifier);
        if (!target) return node.alt ?? "";
        let url = target.url;
        if (!/^https?:\/\//i.test(url)) {
          try { url = decodeURIComponent(url); } catch { return node.alt ?? ""; }
        }
        return image(url, node.alt ?? "", key, target.title);
      }
      case "html": {
        const value = stripAppMarkup(node.value);
        return value.trim() === "" ? null : value;
      }
      case "definition": return null;
      default: return children;
    }
  }

  return <div className="min-w-0 break-words text-[13.5px] leading-relaxed [&>*+*]:mt-3 [&_h1]:text-xl [&_h1]:font-bold [&_h2]:mt-5 [&_h2]:text-base [&_h2]:font-bold [&_h3]:font-semibold [&_h4]:font-semibold [&_h5]:font-semibold [&_h6]:font-semibold [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:list-decimal [&_ol]:pl-5 [&_li+li]:mt-1 [&_li>ul]:mt-1 [&_li>ol]:mt-1 [&_blockquote]:border-l-2 [&_blockquote]:border-[var(--border)] [&_blockquote]:pl-3 [&_blockquote]:text-[var(--muted-foreground)] [&_a]:text-[var(--primary)] [&_a]:underline [&_code]:rounded [&_code]:bg-[var(--muted)] [&_code]:px-1 [&_pre]:overflow-x-auto [&_pre]:rounded-lg [&_pre]:bg-[var(--muted)] [&_pre]:p-3 [&_pre_code]:p-0 [&_hr]:border-[var(--border)]">
    {tree.children.map(render)}
  </div>;
}
