const HEADINGS = new Set(["成就卡建议", "下期计划建议"]);

/** Markdown 形态:只含两种 ### 小节与 `-` 列表项;条数/长度/复述/mock 规则不变。 */
function formatMarkdownSuggestion(text: string, content: string): string | null {
  const review = content.replace(/\s+/g, " ").trim();
  const sections: string[] = [];
  let heading: string | null = null;
  let items: string[] = [];
  const flush = (): boolean => {
    if (heading === null) return true;
    if (items.length === 0 || items.length > 3) return false;
    sections.push(`### ${heading}\n${items.join("\n")}`);
    return true;
  };
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (trimmed === "") continue;
    const h = /^###\s+(.+)$/.exec(trimmed);
    if (h) {
      if (!flush()) return null;
      const name = h[1].trim();
      if (!HEADINGS.has(name)) return null;
      heading = name;
      items = [];
      continue;
    }
    const item = /^-\s+(.+)$/.exec(trimmed);
    if (!item || heading === null) return null;
    const value = item[1].trim().replace(/\s+/g, " ");
    if (!value || value.length > 300 || /mock\s*回复/i.test(value)) return null;
    if (review && value.includes(review)) return null;
    items.push(`- ${value}`);
  }
  if (!flush()) return null;
  return sections.length ? sections.join("\n\n") : null;
}

/** legacy JSON 形态(旧 prompt/存量建议):规则与历史上线版本一致。 */
function formatJsonSuggestion(json: string, content: string): string | null {
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    return null;
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  if (Object.keys(value).some((key) => key !== "achievements" && key !== "plans")) return null;
  const review = content.replace(/\s+/g, " ").trim();
  const sections: string[] = [];
  for (const [key, heading] of [["achievements", "成就卡建议"], ["plans", "下期计划建议"]] as const) {
    const entries: unknown = (value as Record<string, unknown>)[key];
    if (!Array.isArray(entries) || entries.length > 3) return null;
    const items: string[] = [];
    for (const entry of entries) {
      if (typeof entry !== "string") return null;
      const text = entry.trim();
      if (!text || text.length > 300 || /mock\s*回复/i.test(text)) return null;
      if (review && text.replace(/\s+/g, " ").includes(review)) return null;
      // Keep each suggestion a single Markdown list item, not a nested review.
      items.push(`- ${text.replace(/\s+/g, " ")}`);
    }
    if (items.length) sections.push(`### ${heading}\n${items.join("\n")}`);
  }
  return sections.length ? sections.join("\n\n") : null;
}

/** Validate optional AI output before displaying it; never display raw replies. */
export function formatReviewSuggestion(raw: string | null, content: string): string | null {
  if (!raw) return null;
  const text = raw.trim().replace(/^```(?:markdown|md|json)?\s*\n([\s\S]*?)\n```$/i, "$1").trim();
  if (text === "") return null;
  return text.startsWith("{") ? formatJsonSuggestion(text, content) : formatMarkdownSuggestion(text, content);
}
