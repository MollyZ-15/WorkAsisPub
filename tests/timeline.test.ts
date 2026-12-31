import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { navItemsFor } from "@/components/shell/nav-items";
import DiaryArchive from "@/components/diary/DiaryArchive";
import ReviewEditor from "@/components/review/ReviewEditor";
import Timeline from "@/components/timeline/Timeline";

vi.mock("next/navigation", () => ({ usePathname: () => "/",  useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("swr", () => ({
  default: (key: string) => ({
    data:
      key === "/api/diary" || key === "/api/review/history"
        ? { items: [] }
        : key?.startsWith("/api/notes")
          ? { date: "2026-09-10", notes: "Diary text" }
          : {
              id: "2026-09-W2",
              status: "confirmed",
              confirmed: "Review text",
              draft: null,
              suggestion: "Suggestion",
              template: "Template",
            },
    mutate: vi.fn(),
  }),
  useSWRConfig: () => ({ mutate: vi.fn() }),
}));

it("has one shared timeline navigation entry instead of separate archives", () => {
  expect(
    navItemsFor("life").filter((item) =>
      ["/timeline", "/diary", "/review"].includes(item.href),
    ).map(({ href, label }) => ({ href, label })),
  ).toEqual([{ href: "/timeline", label: "时光轴" }]);
});

it("defaults to today's reading card and limits archive filters to all, diary and review", () => {
  const html = renderToStaticMarkup(
    React.createElement(Timeline, { initialDate: "2026-09-10" }),
  );
  const archive = html.slice(html.indexOf("<aside"), html.indexOf("</aside>"));
  expect(archive).toContain("全部");
  expect(archive).toContain("日记");
  expect(archive).toContain("复盘");
  expect(archive).not.toContain("周复盘");
  expect(archive).not.toContain("月复盘");
  expect(archive).not.toContain("年复盘");
  expect(html).toContain("＋ 日记");
  expect(html).toContain("本周复盘");
  expect(html).toContain("Diary text");
  expect(html).not.toContain("保存修改");
});

it("composes the diary editor without its old page header, archive or date controls", () => {
  const html = renderToStaticMarkup(
    React.createElement(DiaryArchive, {
      initialDate: "2026-09-10",
      embedded: true,
    }),
  );
  expect(html).toContain("Diary text");
  expect(html).not.toContain("日记归档");
  expect(html).not.toContain("日记日期归档");
  expect(html).not.toContain('type="date"');
  expect(html).not.toContain("<details");
  expect(html).toMatch(/编辑<\/button><button[^>]*>删除<\/button>/);
});

it("composes the review editor in the same card without its separate archive or period header", () => {
  const html = renderToStaticMarkup(
    React.createElement(ReviewEditor, {
      initialId: "2026-09-W2",
      initialKind: "week",
      embedded: true,
    }),
  );
  expect(html).toContain("Review text");
  expect(html).toContain("Suggestion");
  expect(html).not.toContain("历史复盘");
  expect(html).not.toContain("上一期");
  expect(html).not.toContain("<details");
  expect(html).toMatch(/编辑<\/button><button[^>]*>删除<\/button><button[^>]*>改模板<\/button>/);
});

it("bounds only the desktop workspace and gives each pane its own scroll area", () => {
  const html = renderToStaticMarkup(React.createElement(Timeline, { initialDate: "2026-09-10" }));
  expect(html).toContain("md:h-[calc(100dvh-3.75rem)]");
  expect(html).toContain("min-h-0 flex-1");
  const archive = html.match(/<aside[^>]*class="([^"]*)"/)![1];
  const content = html.match(/<article[^>]*class="([^"]*)"/)![1];
  // 存档栏自身不滚:内部列表区滚动,底部「打开 Obsidian」固定沉底
  expect(archive).toContain("min-h-0");
  expect(archive).toContain("md:h-full");
  expect(archive.split(" ")).not.toContain("overflow-y-auto");
  const archiveScroll = html.match(/<div class="([^"]*overflow-y-auto[^"]*)"/)![1];
  expect(archiveScroll).toContain("min-h-0");
  expect(archiveScroll).toContain("flex-1");
  expect(content).toContain("min-h-0");
  expect(content).toContain("md:overflow-y-auto");
  expect(content).not.toContain("max-h-");
});
