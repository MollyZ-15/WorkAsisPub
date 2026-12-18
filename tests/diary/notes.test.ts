import { describe, expect, it } from "vitest";
import { handwrittenDraft, needsTemplateSeed, onlyAutomaticNotes, stripAppMarkup } from "@/lib/diary/notes";

const entry = `### 自动记录

- [[Personal/Goals/2026/我要运动|我要运动]]
  体重:: 53.4 kg
  ^wa-note-a15d1cda-214d-46bb-b3b1-708cd2b3cbba
  <!-- workasis:created:2026-09-20T03:55:50.406Z -->
`;

describe("onlyAutomaticNotes", () => {
  it("treats the automatic section alone as nothing written", () => {
    expect(onlyAutomaticNotes(entry)).toBe(true);
  });

  it("ignores an empty template skeleton and app metadata around the section", () => {
    expect(onlyAutomaticNotes(`### 高光时刻\n\n\n### 感恩小事\n\n\n### 随口说说\n\n${entry}\n<!-- workasis:date:2026-09-19 -->`)).toBe(true);
  });

  it("keeps days the user wrote in, before or after the automatic section", () => {
    expect(onlyAutomaticNotes(`今天很好\n\n${entry}`)).toBe(false);
    expect(onlyAutomaticNotes(`${entry}\n### 明日计划\n早起`)).toBe(false);
  });

  it("counts handwritten text inside a listed entry and leaves untouched notes alone", () => {
    expect(onlyAutomaticNotes("- 手写的一条摘录\n  ^wa-note-bbbbbbbb-1111-2222-3333-444444444444")).toBe(false);
    expect(onlyAutomaticNotes("### 高光时刻\n\n今天很好")).toBe(false);
    expect(onlyAutomaticNotes("")).toBe(false);
  });
});

describe("stripAppMarkup", () => {
  it("removes metadata comments and standalone block ids, keeping the written text", () => {
    expect(stripAppMarkup(entry).trim()).toBe("### 自动记录\n\n- [[Personal/Goals/2026/我要运动|我要运动]]\n  体重:: 53.4 kg");
    expect(stripAppMarkup("手写的一条\n^wa-note-cccccccc-1111-2222-3333-444444444444\n<!-- workasis:date:2026-09-19 -->").trim()).toBe("手写的一条");
  });

  it("leaves block ids that are part of a written line alone", () => {
    expect(stripAppMarkup("记一下 ^wa-note-dddddddd-1111-2222-3333-444444444444 这个块")).toBe("记一下 ^wa-note-dddddddd-1111-2222-3333-444444444444 这个块");
  });
});

describe("handwrittenDraft", () => {
  const template = "### 高光时刻\n\n\n### 感恩小事\n\n\n### 随口说说\n";

  it("seeds empty days and days holding only automatic records", () => {
    expect(handwrittenDraft("", template)).toBe(template);
    expect(handwrittenDraft("   \n", template)).toBe(template);
    expect(handwrittenDraft(entry, template)).toBe(`${template.trim()}\n\n${entry}`);
    expect(needsTemplateSeed("")).toBe(true);
    expect(needsTemplateSeed(entry)).toBe(true);
  });

  it("keeps days that already carry the template or the user's own writing", () => {
    const seeded = `${template.trim()}\n\n${entry}`;
    expect(handwrittenDraft(seeded, template)).toBe(seeded);
    expect(handwrittenDraft(`今天很好\n\n${entry}`, template)).toBe(`今天很好\n\n${entry}`);
    expect(handwrittenDraft("今天很好", template)).toBe("今天很好");
    expect(needsTemplateSeed("今天很好")).toBe(false);
  });

  it("does nothing without a template", () => {
    expect(handwrittenDraft("", "")).toBe("");
    expect(handwrittenDraft(entry, "  \n")).toBe(entry);
  });
});
