"use client";

import { useState } from "react";
import Link from "next/link";
import clsx from "clsx";
import { Plus } from "lucide-react";
import { useBooks, type BookStatus } from "@/lib/hooks/useLibrary";
import BookCover from "@/components/library/BookCover";
import AddBookDialog from "@/components/library/AddBookDialog";
import WereadStatusLight from "@/components/library/WereadStatusLight";
import WereadImport from "@/components/library/WereadImport";
import CollectionHeader, { CollectionSearch, collectionAction } from "@/components/ui/CollectionHeader";
import { useCollectionQuery } from "@/lib/hooks/useCollectionQuery";

const STATUS_BADGES: Record<BookStatus, { label: string; className: string }> = {
  reading: { label: "在读", className: "text-[#667D9B] dark:text-[#9AADC7]" },
  done: { label: "读完", className: "text-[#688573] dark:text-[#9AB5A3]" },
  want: { label: "想读", className: "text-[var(--muted-foreground)]" },
};

type StatusFilter = BookStatus | "all";

const FILTER_LABELS: Record<StatusFilter, string> = {
  all: "全部",
  reading: "在读",
  want: "想读",
  done: "读完",
};

/** 轻量书架卡片,点卡进入作品页。书按最近阅读时间倒序,没读过的排最后。 */
export default function LibraryPage() {
  const { params, search, set } = useCollectionQuery();
  const status = params.get("status");
  const filter: StatusFilter = status === "reading" || status === "want" || status === "done" ? status : "all";
  const query = params.get("q") ?? "";
  const keyword = query.trim().toLocaleLowerCase();
  const [formOpen, setFormOpen] = useState(false);
  const { books, error, isLoading, add, refresh } = useBooks();
  const shown = books
    .filter(book => (filter === "all" || book.status === filter) &&
      (!keyword || [book.title, book.author ?? ""].some(value => value.toLocaleLowerCase().includes(keyword))))
    .sort((a, b) => {
      const ta = a.lastReadAt ?? "";
      const tb = b.lastReadAt ?? "";
      if (ta !== tb) return ta > tb ? -1 : 1;
      return a.rel < b.rel ? -1 : 1;
    });

  return (
    <div className="w-full">
      <CollectionHeader title="图书馆">
          <WereadImport />
          <WereadStatusLight />
          <button
            type="button"
            onClick={() => setFormOpen(true)}
            className={collectionAction}
          >
            <Plus size={14} strokeWidth={2.5} /> 添加书籍
          </button>
      </CollectionHeader>

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <CollectionSearch label="搜索书名或作者" value={query} onChange={value => set("q", value)} />
        {(Object.keys(FILTER_LABELS) as StatusFilter[]).map((f) => (
          <button
            key={f}
            type="button"
            onClick={() => set("status", f === "all" ? "" : f)}
            aria-pressed={filter === f}
            className={clsx(
              "rounded-full px-3 py-1 text-xs font-semibold",
              filter === f
                ? "bg-[var(--primary)] text-white"
                : "bg-[var(--muted)] text-[var(--muted-foreground)]"
            )}
          >
            {FILTER_LABELS[f]}
          </button>
        ))}
      </div>

      {error && (
        <p role="alert" className="mb-4 text-sm text-red-600">
          书架加载失败。
          <button type="button" className="ml-2 underline" onClick={() => void refresh()}>重试</button>
        </p>
      )}
      {error && shown.length === 0 ? null : isLoading ? (
        <p className="text-sm text-[var(--muted-foreground)]">加载中…</p>
      ) : shown.length === 0 ? (
        <p className="text-sm text-[var(--muted-foreground)]">
          {books.length === 0 ? "还没有书，点「添加书籍」开始。" : keyword ? "没有匹配的书籍。" : `没有「${FILTER_LABELS[filter]}」的书。`}
        </p>
      ) : (
        <div className="grid grid-cols-2 gap-x-4 gap-y-5 sm:grid-cols-[repeat(auto-fill,minmax(144px,1fr))]">
          {shown.map((book) => {
            const badge = STATUS_BADGES[book.status];
            const cardId = `book-${encodeURIComponent(book.title)}`;
            const returnTo = `/library${search}#${encodeURIComponent(cardId)}`;
            return (
              <Link
                key={book.rel}
                id={cardId}
                href={`/library/${encodeURIComponent(book.title)}?returnTo=${encodeURIComponent(returnTo)}`}
                className="flex min-w-0 scroll-mt-8 flex-col gap-1 rounded-xl border border-[var(--border)] bg-[var(--card)] p-2 transition-colors hover:border-[var(--primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--primary)]"
              >
                <BookCover book={book} className="aspect-[2/3] w-full max-w-[calc(160px*2/3)] shrink-0 self-center" />
                <div>
                  <p title={book.title} className="truncate text-[13px] font-bold leading-[18px]">{book.title}</p>
                  <p className="truncate text-[11px] leading-4 text-[var(--muted-foreground)]">
                    {book.author ?? "未知作者"}
                  </p>
                </div>
                <div className="mt-auto flex items-center justify-between gap-1 text-[10px] leading-4">
                  <div className="flex min-w-0 flex-wrap items-center gap-x-1">
                    <span className={clsx("shrink-0 whitespace-nowrap font-medium", badge.className)}>
                      {badge.label}
                      {book.status === "reading" && book.progress !== undefined
                        ? ` ${Math.round(book.progress)}%`
                        : null}
                    </span>
                    {book.wereadPending && (
                      <span className="whitespace-nowrap text-[var(--muted-foreground)]">
                        已导入 · 待补全
                      </span>
                    )}
                  </div>
                  {book.rating !== undefined && (
                    <span className="shrink-0 whitespace-nowrap text-[var(--muted-foreground)]" aria-label={`评分 ${book.rating}/5`}>
                      {"★".repeat(book.rating)}
                      <span className="text-[var(--border)]">
                        {"★".repeat(5 - book.rating)}
                      </span>
                    </span>
                  )}
                </div>
              </Link>
            );
          })}
        </div>
      )}

      {formOpen && (
        <AddBookDialog onClose={() => setFormOpen(false)} onSave={add} />
      )}
    </div>
  );
}
