"use client";

import Link from "next/link";
import Card from "@/components/ui/Card";
import BookCover from "@/components/library/BookCover";
import { useBooks } from "@/lib/hooks/useLibrary";

export default function LibraryCard() {
  const { books, error, isLoading } = useBooks();
  const recent = books
    .filter((book) => book.status === "reading" || book.status === "done")
    .sort((a, b) => (Date.parse(b.lastReadAt ?? "") || 0) - (Date.parse(a.lastReadAt ?? "") || 0) || a.rel.localeCompare(b.rel));

  return (
    <Card title="图书馆" className="min-w-0 md:col-span-2" right={<Link href="/library">查看全部 →</Link>}>
      {error ? (
        <p className="text-sm">图书馆加载失败，请刷新重试。</p>
      ) : isLoading ? (
        <p className="text-sm">加载中…</p>
      ) : recent.length === 0 ? (
        <p className="text-sm text-[var(--muted-foreground)]">还没有在读或读完的书，去图书馆添加或同步书籍吧。</p>
      ) : (
        <div
          role="region"
          aria-label="最近阅读的书籍，可横向滚动"
          tabIndex={0}
          className="flex min-w-0 max-w-full snap-x snap-proximity items-start gap-3 overflow-x-auto px-1 pt-1 pb-3 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--primary)]"
        >
          {recent.map((book) => (
            <Link
              key={book.rel}
              href={`/library/${encodeURIComponent(book.title)}`}
              className="w-[120px] max-w-[calc(100%-24px)] shrink-0 snap-start rounded-[12px] p-2 transition-colors hover:bg-[var(--muted)] focus-visible:outline-2 focus-visible:outline-[var(--primary)]"
            >
              <BookCover book={book} className="mx-auto h-[126px] w-[84px] shadow-sm" />
              <h3 title={book.title} className="mt-1.5 truncate text-xs font-bold">{book.title}</h3>
              {book.author && <p className="mt-1 truncate text-xs text-[var(--muted-foreground)]">{book.author}</p>}
              <div className="mt-1 space-y-0.5 text-[11px] text-[var(--muted-foreground)]">
                {book.lastReadAt && (
                  <p className="whitespace-nowrap">最近阅读 <time dateTime={book.lastReadAt} title={book.lastReadAt}>{new Date(Date.parse(book.lastReadAt) + 8 * 3600_000).toISOString().slice(5, 10)}</time></p>
                )}
              </div>
            </Link>
          ))}
        </div>
      )}
    </Card>
  );
}
