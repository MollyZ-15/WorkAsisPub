import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmTable } from "micromark-extension-gfm-table";
import { gfmTableFromMarkdown } from "mdast-util-gfm-table";
import type { Nodes } from "mdast";

export function parseKnowledgeMarkdown(text: string) {
  return fromMarkdown(text, { extensions: [gfmTable()], mdastExtensions: [gfmTableFromMarkdown()] });
}

const tableKey = (node: Nodes) => JSON.stringify(node, (key, value) => key === "position" ? undefined : value);

export function walkMarkdown(node: Nodes, visit: (node: Nodes) => void) {
  visit(node);
  if ("children" in node) for (const child of node.children) walkMarkdown(child, visit);
}

export function wikiLinks(text: string) {
  const links: { target: string; label?: string; start: number; end: number }[] = [];
  walkMarkdown(parseKnowledgeMarkdown(text), node => {
    if (node.type !== "text" || node.position?.start.offset === undefined || node.position.end.offset === undefined) return;
    const start = node.position.start.offset;
    const raw = text.slice(start, node.position.end.offset);
    for (const match of raw.matchAll(/(?<![\\!])\[\[([^\]\n]+)\]\]/g)) {
      const [target, label] = match[1].split("|");
      links.push({ target, label, start: start + match.index, end: start + match.index + match[0].length });
    }
  });
  return links;
}

export function resolveWikiLink(target: string, paths: string[], current?: string) {
  const name = target.split("#")[0].replace(/\.md$/, "");
  if (!name) return current;
  const matches = paths.filter(rel =>
    [rel.slice(0, -3), rel.slice(5, -3), rel.split("/").at(-1)?.slice(0, -3)].includes(name));
  return matches.length === 1 ? matches[0] : undefined;
}

export function linkedMarkdown(text: string, files: { rel: string; title: string }[], current?: string) {
  const paths = files.map(f => f.rel);
  for (const link of wikiLinks(text).reverse()) {
    const rel = resolveWikiLink(link.target, paths, current);
    if (!rel) continue;
    const label = (link.label ?? files.find(f => f.rel === rel)?.title ?? link.target).replace(/[[\]\\]/g, "\\$&");
    const anchor = link.target.includes("#") ? `#${encodeURIComponent(link.target.slice(link.target.indexOf("#") + 1))}` : "";
    text = text.slice(0, link.start) + `[${label}](/work/knowledge?rel=${encodeURIComponent(rel)}${anchor})` + text.slice(link.end);
  }
  return text;
}

/** Preserve evidence verbatim if the model omitted it while rewriting prose. */
export function preserveEvidence(body: string, documents: { content: string; citation: string }[]) {
  const missing: string[] = [];
  const tree = parseKnowledgeMarkdown(body);
  const present = new Set<string>();
  walkMarkdown(tree, node => {
    if (node.type === "code") present.add(`code:${node.lang ?? ""}:${node.value}`);
    if (node.type === "image") present.add(`image:${node.url}`);
    if (node.type === "table") present.add(`table:${tableKey(node)}`);
    if (node.type === "imageReference") {
      const definition = tree.children.find(n => n.type === "definition" && n.identifier === node.identifier);
      if (definition?.type === "definition") present.add(`image:${definition.url}`);
    }
  });
  for (const doc of documents) {
    const sourceTree = parseKnowledgeMarkdown(doc.content);
    const definitions = new Map(sourceTree.children.flatMap(n => n.type === "definition" ? [[n.identifier, n] as const] : []));
    walkMarkdown(sourceTree, node => {
      let key: string | undefined;
      if (node.type === "code") key = `code:${node.lang ?? ""}:${node.value}`;
      if (node.type === "image") key = `image:${node.url}`;
      if (node.type === "imageReference") {
        const definition = definitions.get(node.identifier);
        if (definition) key = `image:${definition.url}`;
      }
      // Source offsets are excluded so an unchanged table still matches after moving.
      if (node.type === "table") key = `table:${tableKey(node)}`;
      if (!key || present.has(key)) return;
      present.add(key);
      let fragment = doc.content.slice(node.position?.start.offset, node.position?.end.offset);
      if (node.type === "imageReference") {
        const definition = definitions.get(node.identifier)!;
        fragment = `![${(node.alt ?? "").replace(/[[\]]/g, "")}](<${definition.url}>)`;
      }
      missing.push(`${fragment}\n\n出处：${doc.citation}`);
    });
  }
  return missing.length ? `${body.trimEnd()}\n\n## 补充图表与代码\n\n${missing.join("\n\n")}\n` : body;
}
