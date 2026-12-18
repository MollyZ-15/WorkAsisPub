import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import type { Book } from "@/lib/library/library";
import LibraryCard from "@/components/dashboard/LibraryCard";

const state = vi.hoisted(() => ({ books: [] as Book[], isLoading: false, error: null as Error | null }));
vi.mock("@/lib/hooks/useLibrary", () => ({ useBooks: () => state }));
vi.stubGlobal("React", React);
afterEach(() => { state.books = []; state.isLoading = false; state.error = null; });
const book = (title: string, status: Book["status"], lastReadAt?: string): Book => ({
  title, rel: `Personal/Library/${title}.md`, status, lastReadAt, review: "", bookmarks: [],
});

it("shows reading and finished books newest-read first, missing times last, without mutating the list", () => {
  state.books = [book("Missing", "reading"), book("Older", "reading", "2026-09-09T01:00:00Z"),
    { ...book("Newest", "done", "2026-09-10T17:00:00Z"), finished: "2026-09-11" },
    book("Wishlist", "want", "2026-09-11T00:00:00Z")];
  const html = renderToStaticMarkup(createElement(LibraryCard));
  expect(html.indexOf('href="/library/Newest"')).toBeLessThan(html.indexOf('href="/library/Older"'));
  expect(html.indexOf('href="/library/Older"')).toBeLessThan(html.indexOf('href="/library/Missing"'));
  expect(html).not.toContain("Wishlist");
  expect(html).toContain("09-11");
  expect(html).not.toContain("读完");
  expect(html).not.toContain("在读");
  expect(html).not.toContain("已读");
  expect(html).toContain("最近阅读");
  expect(html).toContain('role="region"');
  expect(html).toContain('tabindex="0"');
  expect(html).toContain("overflow-x-auto");
  expect(html).toContain("shrink-0");
  expect(state.books[0].title).toBe("Missing");
});

it("renders loading, error and empty states without inventing dates", () => {
  state.isLoading = true;
  expect(renderToStaticMarkup(createElement(LibraryCard))).toContain("加载中");
  state.error = new Error("offline");
  expect(renderToStaticMarkup(createElement(LibraryCard))).toContain("加载失败");
  state.error = null; state.isLoading = false;
  expect(renderToStaticMarkup(createElement(LibraryCard))).toContain("还没有");
  state.books = [book("No date", "done")];
  expect(renderToStaticMarkup(createElement(LibraryCard))).not.toContain("<time");
});
