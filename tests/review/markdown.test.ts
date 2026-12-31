import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { parseHTML } from "linkedom";
import ReviewMarkdown from "@/components/review/ReviewMarkdown";

const render = (content: string) => renderToStaticMarkup(React.createElement(ReviewMarkdown, { content, reviewId: "2026-09-W2" }));

describe("review Markdown reading view", () => {
  it("uses Structural Tables geometry for rectangular row and column merges", () => {
    const html = render("| 分类 | 金额 | 明细 |\n| --- | --- | --- |\n| 合并区域 | < | 甲 |\n| ^ | < | 乙 |\n| 尾行 | 100 | 丙 |");
    const { document } = parseHTML(html);
    const rows = document.querySelectorAll("tbody tr");
    const anchor = rows[0].querySelector("td")!;
    expect(anchor.getAttribute("rowSpan")).toBe("2");
    expect(anchor.getAttribute("colSpan")).toBe("2");
    expect(rows[1].querySelectorAll("td")).toHaveLength(1);
    expect(rows[1].textContent).toBe("乙");
    expect(rows[2].querySelectorAll("td")).toHaveLength(3);
    expect(rows[2].textContent).toBe("尾行100丙");
  });

  it("preserves escaped merge markers and repeated symbols as literal text", () => {
    const html = render("| 标记 | 内容 |\n| --- | --- |\n| \\< | \\^ |\n| ^^ | << |");
    const { document } = parseHTML(html);
    const values = Array.from(document.querySelectorAll("tbody td"), cell => cell.textContent);
    expect(values).toEqual(["<", "^", "^^", "<<"]);
  });

  it("preserves invalid merge tables without dropping cells", () => {
    const html = render("| 分类 | 金额 |\n| --- | --- |\n| 区域 | < |\n| ^ | 保留 |");
    const { document } = parseHTML(html);
    expect(document.querySelectorAll("tbody td")).toHaveLength(4);
    expect(document.querySelector("tbody")?.textContent).toContain("保留");
  });

  it("renders diary remote, local, reference and Obsidian images with diary context", () => {
    const html = renderToStaticMarkup(React.createElement(ReviewMarkdown, {
      diaryDate: "2026-09-09",
      content: '![Remote](https://example.com/photo.png)\n\n![Local](images/my%20photo.png)\n\n![[photo.png|320]]\n\n![Ref][photo]\n\n[photo]: Attachments/photo.png',
    }));
    expect(html.match(/<img /g)).toHaveLength(4);
    expect(html).toContain('src="https://example.com/photo.png"');
    expect(html).toContain('/api/diary/image?date=2026-09-09&amp;path=images%2Fmy+photo.png');
    expect(html).toContain('width="320"');
    expect(html).not.toContain('/api/review/image');
  });

  it("renders Sheet Plus .univer embeds as read-only tables with note context", () => {
    const html = renderToStaticMarkup(React.createElement(ReviewMarkdown, {
      diaryDate: "2026-11-18",
      content: "按 10% 年化:\n\n![[攒钱测算.univer#Sheet1|A1:K8]]\n\n![[表.univer]]",
    }));
    // 表格数据由客户端组件挂载后按需请求;服务端首帧只渲染占位块。
    const { document } = parseHTML(html);
    expect(document.querySelectorAll("span").length).toBeGreaterThanOrEqual(2);
    expect(html.match(/正在加载表格/g)).toHaveLength(2);
    expect(html).toContain("按 10% 年化");
    // 原文的 .univer 引用不再作为裸露文本输出。
    expect(html).not.toContain("![[攒钱测算.univer");
  });

  it("renders lists, quotes, emphasis, links and code", () => {
    const html = render("# Review\n\n> *Reflect*\n\n3. First\n4. Second\n\n- Item\n  - Nested\n\n`inline`\n\n```js\nconst x = 1;\n```\n\n[Website](https://example.com)\n\n[Reference][ref]\n\n[ref]: /review");
    expect(html).toContain("<h1>Review</h1>");
    expect(html).toContain("<blockquote><p><em>Reflect</em></p></blockquote>");
    expect(html).toContain('<ol start="3">');
    expect(html).toContain("<ul>");
    expect(html).toContain("<code>inline</code>");
    expect(html).toContain('<pre data-language="js"><code class="language-js">const x = 1;</code></pre>');
    expect(html).toContain('href="https://example.com"');
    expect(html).toContain('href="/review"');
  });

  it("does not execute raw HTML or unsafe links", () => {
    const html = render('<script>alert(1)</script>\n\n[click](javascript:alert%281%29)\n\n[data](data:text/html,hi)\n\n![photo](https://example.com/tracker.png)');
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("href=");
    expect(html).toContain('<img');
    expect(html).toContain('referrerPolicy="no-referrer"');
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain("click");
    expect(html).toContain("photo");
  });

  it("renders local Markdown images, references and sized Obsidian embeds", () => {
    const html = render('![Photo](../../../Attachments/my%20photo.png)\n\n![Reference][photo]\n\n[photo]: Personal/Attachments/photo.png\n\n![[照片.png|320]]\n\n![[photo.png|640x480]]');
    expect(html).toContain("path=..%2F..%2F..%2FAttachments%2Fmy+photo.png");
    expect(html).toContain("path=Personal%2FAttachments%2Fphoto.png");
    expect(html).toContain('width="320"');
    expect(html).toContain('width="640" height="480"');
    expect(html.match(/<img /g)).toHaveLength(4);
  });

  it("preserves code and escaped embeds and blocks unsafe image schemes", () => {
    const html = render('`![[photo.png]]`\n\n```md\n![[photo.png]]\n```\n\n\\![[photo.png]]\n\n![bad](javascript:alert%281%29)\n\n![bad](file:///secret.png)\n\n![[note]]');
    expect(html).not.toContain("<img");
    expect(html).toContain("![[photo.png]]");
    expect(html).toContain("![[note]]");
  });

  it("hides app block ids and metadata while keeping the written entry", () => {
    const html = render('### 自动记录\n\n- [[Personal/Goals/2026/我要运动|我要运动]]\n  体重:: 53.4 kg\n  ^wa-note-a15d1cda-214d-46bb-b3b1-708cd2b3cbba\n  <!-- workasis:created:2026-09-20T03:55:50.406Z -->\n\n<!-- workasis:date:2026-09-19 -->');
    expect(html).not.toContain("wa-note-");
    expect(html).not.toContain("workasis:");
    expect(html).not.toContain("2026-09-20T03:55:50");
    expect(html).toContain("我要运动");
    expect(html).toContain("体重:: 53.4 kg");
  });

  it("drops blocks that hold nothing but app markers", () => {
    const html = render("- ^wa-note-aaaaaaaa-1111-2222-3333-444444444444\n\n<!-- workasis:created:2026-09-20T00:00:00.000Z -->");
    expect(html).not.toContain("<li");
    expect(html).not.toContain("<p");
  });

  it("renders knowledge tables, local figures, code language and section anchors", () => {
    const html = renderToStaticMarkup(React.createElement(ReviewMarkdown, {
      knowledgeRel: "Work/wiki/主题/技术.md",
      content: "# 技术\n\n## 实验结果\n\n| 样本 | 准确率 |\n| --- | ---: |\n| 100 | 92% |\n\n![实验图](Work/raw/assets/chart.png)\n\n```python\nprint(42)\n```",
    }));
    expect(html).toContain('id="实验结果"');
    expect(html).toContain("<table");
    expect(html).toContain("<thead>");
    expect(html).toContain("92%");
    expect(html).toContain("/api/work/learning/image?path=Work%2Fraw%2Fassets%2Fchart.png");
    // 笔记路径一起带给图片路由，相对路径的图按笔记所在目录解析
    expect(html).toContain("rel=Work%2Fwiki%2F");
    expect(html).toContain('class="language-python"');
  });
});

it("preserves authored newlines only when writing archive rendering opts in, without rewriting Markdown structure", () => {
  const input="一、个人贡献\n第一项 **技术** 工作\n第二项结果\n\n二、其他\n1. 一级\n   - 二级\n\n| 项 | 值 |\n| --- | --- |\n| A | B |\n\n```text\nline 1\nline 2\n```";
  const preserved=renderToStaticMarkup(React.createElement(ReviewMarkdown,{content:input,preserveSoftBreaks:true}));
  const {document}=parseHTML(preserved);
  const paragraph=document.querySelector("p")!;
  expect(paragraph.getAttribute("style")).toContain("white-space:pre-wrap");
  expect(paragraph.textContent).toBe("一、个人贡献\n第一项 技术 工作\n第二项结果");
  expect(document.querySelector("ol li ul li")?.textContent).toBe("二级");
  expect(document.querySelector("table tbody td")?.textContent).toBe("A");
  expect(document.querySelector("pre code")?.textContent).toBe("line 1\nline 2");
  expect(render(input)).not.toContain("white-space:pre-wrap");
  const oneLine=renderToStaticMarkup(React.createElement(ReviewMarkdown,{content:"原文本来只有一行。",preserveSoftBreaks:true}));
  expect(parseHTML(oneLine).document.querySelector("p")?.textContent).toBe("原文本来只有一行。");
});
