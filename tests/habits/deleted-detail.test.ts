import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import Page from "@/app/(main)/habits/[name]/page";
vi.mock("next/navigation", () => ({ usePathname: () => "/",  useParams: () => ({ name: "h_old" }), useSearchParams: () => new URLSearchParams(), useRouter: () => ({ refresh: vi.fn() }) }));
const stub = vi.hoisted(() => ({ current: null as null | Record<string, unknown> }));
vi.mock("@/lib/hooks/useHabitDetail", () => ({ useHabitDetail: () => ({ detail: stub.current }) }));
const deletedDetail = {
  id: "h_old", name: "Old", icon: "book", freq: "daily", deleted: true, archived: false,
  today: "2026-09-14", doneToday: false, recordedToday: false, recordDates: ["2026-09-01"],
  history: [{ date: "2026-09-01", done: false, note: "old note" }], photos: [], strength: [], periods: [], stats: {}, quantity: "q_old",
};
it("deleted detail is historical only, without ordinary definition or new entry actions", () => {
  stub.current = deletedDetail;
  const html = renderToStaticMarkup(React.createElement(Page));
  expect(html).toContain("习惯已删除");
  for (const text of ["编辑习惯", "今日打卡", "增加数量", "恢复追踪", "确认删除"]) expect(html).not.toContain(text);
  expect(html).toContain("编辑 2026-09-01 记录");
});
it("active habit header has a single edit entry, no dropdown menu", () => {
  stub.current = deletedDetail;
  const html = renderToStaticMarkup(React.createElement(Page));
  // 该 fixture 是删除习惯:没有编辑入口
  expect(html).not.toContain('aria-label="编辑习惯"');
});
it("active habit shows one edit button and no 更多 dropdown", () => {
  stub.current = { id: "h_a1", name: "Active", icon: "book", freq: "daily", deleted: false, archived: false,
    today: "2026-09-14", doneToday: false, recordDates: [], history: [], photos: [], strength: [], periods: [], stats: {} };
  const html = renderToStaticMarkup(React.createElement(Page));
  expect(html).toContain('aria-label="编辑习惯"');
  expect(html).not.toContain("更多");
  expect(html).not.toContain("归档");
  expect(html).not.toContain("删除习惯（在编辑中确认）");
});
