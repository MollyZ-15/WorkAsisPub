import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import BookPage from "@/app/(main)/library/[title]/page";
import type { Book } from "@/lib/hooks/useLibrary";

const { book } = vi.hoisted(() => ({
  book: {
    rel: "Personal/Library/A book.md",
    title: "A book",
    status: "reading",
    review: "Existing review",
    bookmarks: [],
  } as Book,
}));

vi.mock("next/navigation", () => ({
  usePathname: () => "/", useParams: () => ({ title: "A%20book" }), useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/lib/hooks/useLibrary", () => ({
  useBook: () => ({ book, error: undefined, isLoading: false, update: vi.fn() }),
}));

it.each([1, 3])("renders %i complete highlights in a bounded, labelled list", (count) => {
  book.bookmarks = ["First line\nSecond line", "Another highlight\nIts continuation", "x".repeat(200)].slice(0, count);
  const html = renderToStaticMarkup(createElement(BookPage));
  const heading = html.match(/<h2\b[^>]*id="bookmarks-heading"[^>]*>[\s\S]*?<\/h2>/)?.[0];
  expect(heading).toContain(`划线素材 (${count})`);
  expect(heading).toContain("微信读书同步 · 只追加");
  expect(heading).toContain("flex-wrap");

  const list = html.match(/<ul\b[^>]*>[\s\S]*?<\/ul>/)?.[0];
  expect(list).toBeDefined();
  expect(list).toContain('aria-labelledby="bookmarks-heading"');
  expect(list).toContain('tabindex="0"');
  expect(list).toContain("focus-visible:outline");
  expect(list).toContain("max-h-[min(320px,45dvh)]");
  expect(list).toContain("overflow-y-auto");
  expect(list).not.toMatch(/(?:^|\s)(?:h|min-h)-/);
  expect(list).not.toContain("划线素材");
  expect(html.match(/overflow-y-auto/g)).toHaveLength(1);

  const rows = [...list!.matchAll(/<li\b[^>]*>[\s\S]*?<\/li>/g)].map(([row]) => row);
  expect(rows).toHaveLength(count);
  rows.forEach((row, index) => {
    expect(row).toContain(book.bookmarks[index]);
    expect(row).not.toMatch(/odd:bg-|even:bg-/);
    expect(row).toContain("border-b");
    expect(row).toContain("last:border-b-0");
    expect(row).toContain("px-3 py-3");
    expect(row).not.toContain("我的想法");
    expect(row).toContain("items-start justify-between");
    expect(row).toContain("whitespace-pre-wrap");
    expect(row).toContain("[overflow-wrap:anywhere]");
    expect(row).not.toMatch(/truncate|line-clamp/);
    expect(row).toMatch(/<button[^>]*class="shrink-0 [^"]*">引用<\/button>/);
  });
});

it("omits the highlights section when there are no bookmarks", () => {
  book.bookmarks = [];
  const html = renderToStaticMarkup(createElement(BookPage));
  expect(html).not.toContain("划线素材");
  expect(html).not.toContain("bookmarks-heading");
  expect(html).toContain("Existing review");
});

it("styles the original passage separately from its closely spaced comment", () => {
  book.bookmarks = ["Original\n\nAnother paragraph\n\nMy comment"];
  book.bookmarkDetails = [{ quote: "Original\n\nAnother paragraph", comment: "My comment" }];
  const html = renderToStaticMarkup(createElement(BookPage));
  expect(html).toMatch(/<span[^>]*class="[^"]*text-\[var\(--foreground\)\][^"]*"[^>]*>Original\n\nAnother paragraph<\/span>/);
  expect(html).not.toContain("<em");
  expect(html).toMatch(/<span[^>]*class="[^"]*rounded-[^"]*border[^"]*"[^>]*>我的想法<\/span>/);
  expect(html).not.toContain("lucide-lightbulb");
  expect(html).toContain("text-[11px] text-[var(--muted-foreground)]");
  expect(html).toMatch(/<span[^>]*>My comment<\/span>/);
  expect(html).toContain("gap-1");
  expect(html.match(/>引用<\/button>/g)).toHaveLength(1);
  delete book.bookmarkDetails;
});
