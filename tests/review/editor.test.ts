import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import useSWR from "swr";
import ReviewEditor from "@/components/review/ReviewEditor";
import LiveMarkdownEditor from "@/components/ui/LiveMarkdownEditor";

vi.mock("swr", () => ({ default: vi.fn() }));

describe("review draft actions", () => {
  it.each(["none", "draft", "confirmed"] as const)("opens embedded %s records for reading and enters editing only on explicit intent", (status) => {
    vi.mocked(useSWR).mockImplementation(() => ({ data: { id: "2026", kind: "year", status, draft: status === "draft" ? "Saved draft" : null, confirmed: status === "confirmed" ? "Saved review" : null, suggestion: null, template: "Template", items: [] }, mutate: vi.fn(), isLoading: false, isValidating: false, error: undefined }));
    const reading = renderToStaticMarkup(React.createElement(ReviewEditor, { initialId: "2026", initialKind: "year", embedded: true }));
    expect(reading).not.toContain('type="file"');
    expect(reading).not.toContain("确认保存");
    const editing = renderToStaticMarkup(React.createElement(ReviewEditor, { initialId: "2026", initialKind: "year", embedded: true, initialEdit: true }));
    expect(editing).toContain('type="file"');
    expect(editing).toContain("取消编辑");
  });
  it.each(["none", "draft", "confirmed"] as const)("offers discard only for drafts (%s)", (status) => {
    vi.mocked(useSWR).mockImplementation(() => ({
      data: {
        id: "2026", kind: "year", status,
        draft: status === "draft" ? "# Generated draft" : null,
        confirmed: status === "confirmed" ? "# Saved review\n\n## Highlights\n\n- **Shipped** the feature" : null,
        suggestion: status === "confirmed" ? "### Next steps\n\n- Keep going" : null, template: "Template", items: [],
      },
      error: undefined,
      isLoading: false,
      isValidating: false,
      mutate: vi.fn(),
    }));
    const html = renderToStaticMarkup(React.createElement(ReviewEditor, {
      initialId: "2026", initialKind: "year",
    }));
    expect(html.includes("丢弃草稿")).toBe(status === "draft");
    expect(html.includes(">编辑</button>")).toBe(status === "confirmed");
    expect(html.includes(">删除</button>")).toBe(status === "confirmed");
    if (status === "confirmed") {
      expect(html).toContain("Saved review");
      expect(html).toContain("<h1>Saved review</h1>");
      expect(html).toContain("<h2>Highlights</h2>");
      expect(html).toContain("<strong>Shipped</strong>");
      expect(html).toContain("<h3>Next steps</h3>");
      expect(html).toContain("flex-wrap items-center justify-end");
      expect(html).toMatch(/编辑<\/button><button[^>]*>删除<\/button><button[^>]*>改模板<\/button>/);
      expect(html.indexOf(">编辑</button>")).toBeLessThan(html.indexOf("<h1>Saved review</h1>"));
      expect(html.indexOf(">删除</button>")).toBeLessThan(html.indexOf("<h1>Saved review</h1>"));
      expect(html.indexOf("改模板")).toBeLessThan(html.indexOf("<h1>Saved review</h1>"));
      expect(html).not.toContain("<textarea");
      expect(html).not.toContain(">确认保存</button>");
    }
    if (status === "draft") {
      // CodeMirror mounts in an effect; SSR only renders its empty host.
      const host = renderToStaticMarkup(React.createElement(LiveMarkdownEditor, {
        value: "# Generated draft", onChange: vi.fn(), className: "w-full",
      }));
      expect(host).toMatch(/^<div\b[^>]*><\/div>$/);
      expect(html).toContain(host);
      expect(html).not.toContain("# Generated draft");
      expect(html).not.toContain("<textarea");
      expect(html).toContain("上传图片");
      expect(html).toContain("从已有图片选用");
      expect(html).not.toContain("阅读预览");
      expect(html).not.toContain("返回编辑");
      expect(html).not.toContain('hidden=""');
      expect(html).toContain('type="file"');
      expect(html).toContain("可拖入多张图片");
      for (const label of ["让 AI 重写", "确认保存", "丢弃草稿", "改模板"]) {
        expect(html.indexOf(label)).toBeGreaterThan(-1);
        expect(html.indexOf(label)).toBeLessThan(html.indexOf("上传图片"));
      }
    }
  });
});
