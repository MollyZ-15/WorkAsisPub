import { describe, it, expect } from "vitest";
import { parseFrontmatter, serializeFrontmatter, FrontmatterError } from "@/lib/vault/frontmatter";

describe("frontmatter", () => {
  it("parses yaml-like key-values and keeps body intact", () => {
    const raw = `---\nhabits: {运动: true, 阅读: false}\ncustom: 7\n---\n## 生活小记\n今天很开心。\n`;
    const { data, body } = parseFrontmatter(raw);
    expect(data.habits).toEqual({ 运动: true, 阅读: false });
    expect(data.custom).toBe(7);
    expect(body).toContain("## 生活小记");
    expect(body).toContain("今天很开心。");
  });

  it("round-trips without losing body content", () => {
    const raw = `---\ncustom: 5\n---\n手写内容 ![[img.jpg]] #tag\n`;
    const { data, body } = parseFrontmatter(raw);
    expect(serializeFrontmatter(data, body)).toContain("手写内容 ![[img.jpg]] #tag");
  });

  it("throws FrontmatterError on malformed block", () => {
    expect(() => parseFrontmatter(`---\n: : bad\n---\nx`)).toThrow(FrontmatterError);
  });

  it("returns empty data when no frontmatter", () => {
    const { data, body } = parseFrontmatter(`# 只有正文\n`);
    expect(data).toEqual({});
    expect(body).toBe("# 只有正文\n");
  });
});
