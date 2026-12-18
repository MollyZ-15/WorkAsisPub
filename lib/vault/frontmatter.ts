import YAML from "yaml";

export class FrontmatterError extends Error {
  readonly raw: string;

  constructor(message: string, raw: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "FrontmatterError";
    this.raw = raw;
  }
}

const FRONTMATTER_RE = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/;

/**
 * 解析 Markdown 文本开头的 YAML frontmatter 块。
 * 无 frontmatter 时返回空 data 与原始 body；解析失败抛 FrontmatterError。
 */
export function parseFrontmatter(raw: string): {
  data: Record<string, unknown>;
  body: string;
} {
  const match = FRONTMATTER_RE.exec(raw);
  if (!match) {
    return { data: {}, body: raw };
  }

  let parsed: unknown;
  try {
    parsed = YAML.parse(match[1]);
  } catch (err) {
    throw new FrontmatterError(
      `frontmatter YAML 解析失败: ${err instanceof Error ? err.message : String(err)}`,
      raw,
      { cause: err }
    );
  }

  if (parsed === null || parsed === undefined) {
    return { data: {}, body: raw.slice(match[0].length) };
  }
  if (typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new FrontmatterError("frontmatter 必须是 YAML 映射（key-value）", raw);
  }

  return {
    data: parsed as Record<string, unknown>,
    body: raw.slice(match[0].length),
  };
}

/**
 * 序列化 frontmatter 数据并与 body 拼接；body 原样保留，不做任何修改。
 */
export function serializeFrontmatter(
  data: Record<string, unknown>,
  body: string
): string {
  const yaml = YAML.stringify(data).replace(/\n$/, "");
  return `---\n${yaml}\n---\n${body}`;
}
