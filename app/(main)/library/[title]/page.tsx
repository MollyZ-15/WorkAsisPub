"use client";

import { Suspense, useRef, useState } from "react";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import clsx from "clsx";
import { ChevronLeft, Pencil } from "lucide-react";
import { useBook, type BookStatus } from "@/lib/hooks/useLibrary";
import BookCover from "@/components/library/BookCover";
import ReviewMarkdownEditor from "@/components/library/ReviewMarkdownEditor";
import AddBookDialog from "@/components/library/AddBookDialog";
import { collectionAction } from "@/components/ui/CollectionHeader";

const STATUS_LABELS: Record<BookStatus, string> = {
  reading: "在读",
  want: "想读",
  done: "读完",
};

function BookDetail({ title }: { title: string }) {
  const returnTo = useSearchParams().get("returnTo");
  const backHref = returnTo?.startsWith("/library?") || returnTo?.startsWith("/library#") ? returnTo : "/library";
  const { book, error, isLoading, update, refresh } = useBook(title);
  const [goalDraft, setGoalDraft] = useState<string | null>(null);
  const [goalError, setGoalError] = useState<string | null>(null);
  const [goalSaving, setGoalSaving] = useState(false);
  const goalWrite = useRef(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [editOpen, setEditOpen] = useState(false);

  if (isLoading) {
    return <p className="text-sm text-[var(--muted-foreground)]">加载中…</p>;
  }
  if (book === null) {
    return (
      <div className="space-y-3 text-sm">
        <Link href={backHref} className="inline-flex items-center gap-1 text-[var(--muted-foreground)] hover:underline"><ChevronLeft size={14} /> 图书馆</Link>
        {error ? <p role="alert" className="text-red-600">图书资料加载失败。 <button type="button" className="underline" onClick={() => void refresh()}>重试</button></p>
          : <p className="text-[var(--muted-foreground)]">这本书已移走或不存在。</p>}
      </div>
    );
  }

  const patch = async (p: Parameters<typeof update>[0]) => {
    setSaveError(null);
    try {
      await update(p);
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : "保存失败");
    }
  };
  async function saveGoal() {
    if (goalWrite.current || goalDraft === null) return;
    if (goalDraft === (book?.goal ?? "")) {
      setGoalDraft(null);
      setGoalError(null);
      return;
    }
    goalWrite.current = true;
    setGoalSaving(true);
    setGoalError(null);
    try {
      await update({ goal: goalDraft });
      setGoalDraft(null);
    } catch (err) {
      setGoalError(err instanceof Error ? err.message : "关联目标保存失败");
    } finally {
      goalWrite.current = false;
      setGoalSaving(false);
    }
  }

  return (
    <div className="flex w-full flex-col gap-4">
      {error && <p role="alert" className="text-xs text-red-600">刷新图书资料失败。 <button type="button" className="underline" onClick={() => void refresh()}>重试</button></p>}
      <div className="flex flex-wrap items-center justify-between gap-2">
      <Link
        href={backHref}
        onClick={event => {
          if (goalWrite.current || (goalDraft !== null && goalDraft !== (book.goal ?? "") && !window.confirm("放弃尚未保存的关联目标修改？"))) event.preventDefault();
        }}
        className="flex w-fit items-center gap-1 text-xs font-semibold text-[var(--muted-foreground)] hover:text-[var(--primary)]"
      >
        <ChevronLeft size={14} /> 图书馆
      </Link>
        <button type="button" className={collectionAction} disabled={goalSaving} onClick={() => {
          if (goalDraft !== null && goalDraft !== (book.goal ?? "") && !window.confirm("放弃尚未保存的关联目标修改？")) return;
          setGoalDraft(null);
          setGoalError(null);
          setEditOpen(true);
        }}><Pencil size={14} aria-hidden="true" /> 编辑书籍资料</button>
      </div>
      {editOpen && <AddBookDialog initial={book} onSave={update} onClose={() => setEditOpen(false)} />}

      <section className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-4 gap-y-3 rounded-[18px] border border-[var(--border)] bg-[var(--card)] p-4 shadow-[0_4px_20px_rgba(140,124,240,0.06)]">
        <BookCover book={book} className="aspect-[2/3] w-[72px] sm:row-span-2 sm:w-28" />
        <div className="min-w-0">
          <h1 className="text-lg font-extrabold [overflow-wrap:anywhere]">{book.title}</h1>
          <p className="mt-0.5 text-xs text-[var(--muted-foreground)]">
            {book.author ?? "未知作者"}
            {book.year !== undefined ? ` · ${book.year}` : ""}
          </p>

          <div className="mt-3 flex items-center gap-1">
            {[1, 2, 3, 4, 5].map((n) => (
              <button
                key={n}
                type="button"
                aria-label={`评 ${n} 星`}
                onClick={() => void patch({ rating: n })}
                className={clsx(
                  "text-lg leading-none",
                  book.rating !== undefined && n <= book.rating
                    ? "text-[#F0B429]"
                    : "text-[var(--border)] hover:text-[#F0B429]"
                )}
              >
                ★
              </button>
            ))}
          </div>

        </div>
        <div className="col-span-2 min-w-0 sm:col-span-1 sm:col-start-2">
          <div className="flex w-fit max-w-full flex-wrap gap-1 rounded-full bg-[var(--muted)] p-1">
            {(Object.keys(STATUS_LABELS) as BookStatus[]).map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => void patch({ status: s })}
                className={clsx(
                  "whitespace-nowrap rounded-full px-3 py-1 text-xs font-semibold",
                  book.status === s
                    ? "bg-[var(--card)] text-[var(--primary-strong)] shadow-sm"
                    : "text-[var(--muted-foreground)]"
                )}
              >
                {STATUS_LABELS[s]}
              </button>
            ))}
          </div>

          {book.status === "reading" && (
            <label className="mt-3 flex items-center gap-2 text-xs text-[var(--muted-foreground)]">
              进度
              <input
                type="number"
                min={0}
                max={100}
                value={book.progress ?? 0}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  if (Number.isFinite(v) && v >= 0 && v <= 100) {
                    void patch({ progress: v });
                  }
                }}
                className="w-16 rounded-[8px] border border-[var(--border)] bg-[var(--muted)] px-2 py-1 outline-none focus:border-[var(--primary)]"
              />
              %
            </label>
          )}

          <label className="mt-3 flex items-center gap-2 text-xs text-[var(--muted-foreground)]">
            <span className="shrink-0">关联目标</span>
            <input
              value={goalDraft ?? book.goal ?? ""}
              readOnly={goalSaving}
              onChange={(e) => { setGoalDraft(e.target.value); setGoalError(null); }}
              onBlur={() => { if (!goalError) void saveGoal(); }}
              placeholder="如:今年读12本书"
              className="w-full min-w-0 rounded-[8px] border border-[var(--border)] bg-[var(--muted)] px-2 py-1 outline-none focus:border-[var(--primary)] sm:max-w-40"
            />
          </label>
          {goalError && <p role="alert" className="mt-1 text-xs text-red-600">{goalError} <button type="button" className="underline" onClick={() => void saveGoal()}>重试</button></p>}

          {(book.started !== undefined || book.finished !== undefined) && (
            <p className="mt-3 text-[11px] text-[var(--muted-foreground)]">
              {book.started !== undefined ? `${book.started} 开始` : ""}
              {book.started !== undefined && book.finished !== undefined
                ? " · "
                : ""}
              {book.finished !== undefined ? `${book.finished} 读完` : ""}
            </p>
          )}
        </div>
      </section>

      {saveError !== null && (
        <p className="text-xs text-[#E05B8A]">{saveError}</p>
      )}

      {book.bookmarks.length > 0 && (
        <section className="rounded-[18px] border border-[var(--border)] bg-[var(--card)] p-4">
          <h2
            id="bookmarks-heading"
            className="mb-2 flex flex-wrap items-baseline gap-x-2 gap-y-1 text-sm font-extrabold"
          >
            <span>划线素材 ({book.bookmarks.length})</span>
            <span className="text-[11px] font-normal text-[var(--muted-foreground)]">
              微信读书同步 · 只追加
            </span>
          </h2>
          <ul
            aria-labelledby="bookmarks-heading"
            tabIndex={0}
            className="max-h-[min(320px,45dvh)] overflow-y-auto rounded-[8px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--primary)]"
          >
            {book.bookmarks.map((bm, i) => (
              <li
                key={i}
                className="flex items-start justify-between gap-2 border-b border-[color-mix(in_srgb,var(--border)_50%,transparent)] px-3 py-3 text-xs leading-relaxed last:border-b-0"
              >
                <span className="flex min-w-0 flex-1 flex-col gap-1 whitespace-pre-wrap text-[var(--foreground)] [overflow-wrap:anywhere]">
                  {(book.bookmarkDetails?.[i]?.quote ?? bm) && (
                    <span className="text-[var(--foreground)]">{book.bookmarkDetails?.[i]?.quote ?? bm}</span>
                  )}
                  {book.bookmarkDetails?.[i]?.comment && (
                    <span className="flex items-start gap-1.5 text-[11px] text-[var(--muted-foreground)]">
                      <span className="shrink-0 rounded-[4px] border border-[var(--border)] px-1 text-[10px] leading-[16px]">我的想法</span>
                      <span className="min-w-0 flex-1">{book.bookmarkDetails[i].comment}</span>
                    </span>
                  )}
                </span>
                <button
                  type="button"
                  onClick={() =>
                    void patch({ review: `${book.review}\n\n> ${bm}\n`.trim() })
                  }
                  className="shrink-0 rounded-full bg-[var(--muted)] px-2 py-0.5 text-[11px] font-semibold text-[var(--primary-strong)]"
                >
                  引用
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <ReviewMarkdownEditor
        initial={book.review}
        onSave={(review) => update({ review }).then(() => {})}
      />
    </div>
  );
}

/** 作品页:封面 + 评分 + 状态 + 关联目标 + 观后感长文编辑器。 */
export default function BookPage() {
  const params = useParams<{ title: string }>();
  const title = decodeURIComponent(params.title);
  return (
    <Suspense
      fallback={<p className="text-sm text-[var(--muted-foreground)]">加载中…</p>}
    >
      <BookDetail title={title} />
    </Suspense>
  );
}
