import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import LibraryPage from "@/app/(main)/library/page";
import type { Book } from "@/lib/hooks/useLibrary";

const { books } = vi.hoisted(() => ({ books: [] as Book[] }));

vi.mock("swr", () => ({
  default: (key: string) => ({
    data: key === "/api/library" ? { items: books } : undefined,
    isLoading: false,
    mutate: vi.fn(),
  }),
  useSWRConfig: () => ({ mutate: vi.fn() }),
}));

it("keeps author next to title and secondary metadata below it in each book link", () => {
  books.splice(0, books.length, {
    rel: "Personal/Library/A book.md",
    title: "A book",
    author: "An author",
    year: 1997,
    status: "reading",
    rating: 3,
    progress: 42,
    wereadPending: true,
    review: "",
    bookmarks: [],
  });

  const html = renderToStaticMarkup(createElement(LibraryPage));
  const card = html.match(/<a\b[^>]*href="\/library\/A%20book\?returnTo=[^"]+"[^>]*>([\s\S]*?)<\/a>/)?.[1];
  expect(card).toBeDefined();
  expect(card).not.toContain("1997");
  expect(card).toMatch(/A book<\/p>\s*<p[^>]*>An author<\/p>/);
  expect(card!.indexOf("在读")).toBeGreaterThan(card!.indexOf("An author"));
  expect(card!.indexOf("已导入")).toBeGreaterThan(card!.indexOf("An author"));
  expect(card).toContain("★★★");
  expect(card).toMatch(/在读 42%<\/span>/);
  expect(card).not.toContain("progress-track");

  books[0] = { ...books[0], status: "done", rating: undefined, wereadPending: false };
  const doneHtml = renderToStaticMarkup(createElement(LibraryPage));
  expect(doneHtml).not.toContain("42%");
  expect(doneHtml).not.toContain("★");
  expect(doneHtml).not.toContain("已导入");
});

it("orders books by most recent read, unread books last", () => {
  books.splice(0, books.length,
    {
      rel: "Personal/Library/Old read.md",
      title: "Old read",
      status: "reading",
      lastReadAt: "2026-08-01T10:00:00.000Z",
      review: "",
      bookmarks: [],
    },
    {
      rel: "Personal/Library/Never read.md",
      title: "Never read",
      status: "want",
      review: "",
      bookmarks: [],
    },
    {
      rel: "Personal/Library/Fresh read.md",
      title: "Fresh read",
      status: "reading",
      lastReadAt: "2026-09-08T10:00:00.000Z",
      review: "",
      bookmarks: [],
    },
  );

  const html = renderToStaticMarkup(createElement(LibraryPage));
  const fresh = html.indexOf("Fresh read");
  const old = html.indexOf("Old read");
  const never = html.indexOf("Never read");
  expect(fresh).toBeGreaterThan(-1);
  expect(fresh).toBeLessThan(old);
  expect(old).toBeLessThan(never);
});

it.each([undefined, "https://example.com/cover.jpg"])("keeps long titles compact and caps portrait covers (cover: %s)", (cover) => {
  const title = "A very long book title that should stay on a single line";
  books.splice(0, books.length, {
    rel: "Personal/Library/Long book.md",
    title,
    cover,
    status: "want",
    review: "",
    bookmarks: [],
  });

  const html = renderToStaticMarkup(createElement(LibraryPage));
  const card = html.match(/<a\b[^>]*href="\/library\/[^"]*"[^>]*>[\s\S]*?<\/a>/)?.[0];
  expect(card).toBeDefined();
  expect(card).toMatch(new RegExp(`<p[^>]*title="${title}"[^>]*>${title}</p>`));
  expect(card).toMatch(/<p[^>]*title="[^"]*" class="truncate [^"]*"/);
  expect(card).not.toContain("line-clamp-2");
  expect(card).toContain("aspect-[2/3] w-full max-w-[calc(160px*2/3)] shrink-0 self-center");
  expect(card).toMatch(/<a[^>]*class="[^"]*gap-1 [^"]*p-2 /);
});

it.each([
  { status: "reading", progress: 41.6, label: "在读 42%" },
  { status: "reading", progress: 42.4, label: "在读 42%" },
  { status: "reading", progress: 0, label: "在读 0%" },
  { status: "reading", progress: undefined, label: "在读" },
  { status: "done", progress: 100, label: "读完" },
  { status: "want", progress: 0, label: "想读" },
] as const)("renders $status with progress $progress as '$label' without a bar", ({ status, progress, label }) => {
  books.splice(0, books.length, {
    rel: "Personal/Library/A book.md",
    title: "A book",
    status,
    progress,
    review: "",
    bookmarks: [],
  });

  const html = renderToStaticMarkup(createElement(LibraryPage));
  const card = html.match(/<a\b[^>]*href="\/library\/A%20book\?returnTo=[^"]+"[^>]*>([\s\S]*?)<\/a>/)?.[1];
  expect(card).toBeDefined();
  expect(card).toContain(`>${label}</span>`);
  expect(card).not.toContain("progress-track");
  expect(card).not.toContain('role="progressbar"');
  expect(card).not.toContain("width:");
  expect(card).not.toMatch(/<p[^>]*>\s*<\/p>/);
  if (!label.includes("%")) expect(card).not.toContain("%");
});
