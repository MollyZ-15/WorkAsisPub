"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";
import dayjs from "dayjs";
import { useEvents } from "@/lib/hooks/useEvents";
import { calendarPlansOnDate } from "@/lib/taskbook/plans";
import type { TaskPlan } from "@/lib/taskbook/types";

const tool = "min-h-8 shrink-0 rounded-lg border border-[var(--border)] px-2 py-1 text-xs focus-visible:outline-2 focus-visible:outline-[var(--primary)]";

export default function DaySheet({ date, plans, busy, renderPlan, onClose, onViewDay, onCreate }: {
  date: string;
  plans: TaskPlan[];
  busy: boolean;
  renderPlan: (plan: TaskPlan) => ReactNode;
  onClose: () => void;
  onViewDay: () => void;
  onCreate: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const animation = useRef<Animation | null>(null);
  const closing = useRef(false);
  const heading = useId();
  const { events, error, isLoading } = useEvents(date, date);
  const items = calendarPlansOnDate(plans, date);
  const tasks = items.filter(p => !p.importedEvent);

  useEffect(() => {
    const sheet = dialog.current!;
    const trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const root = document.documentElement;
    const overflow = root.style.overflow;
    const gutter = root.style.scrollbarGutter;
    const x = window.scrollX, y = window.scrollY;
    // Preserve the document's layout/scroll anchor; never fix or offset the body.
    if (window.innerWidth > root.clientWidth) root.style.scrollbarGutter = "stable";
    root.style.overflow = "hidden";
    sheet.showModal();
    closeButton.current?.focus({ preventScroll: true });
    if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      animation.current = sheet.animate([{ transform: "translateY(100%)" }, { transform: "translateY(0)" }], { duration: 220, easing: "cubic-bezier(.22,.7,.25,1)" });
    }
    return () => {
      animation.current?.cancel();
      sheet.close();
      root.style.overflow = overflow;
      root.style.scrollbarGutter = gutter;
      window.scrollTo({ left: x, top: y, behavior: "instant" });
      if (trigger?.isConnected) trigger.focus({ preventScroll: true });
    };
  }, []);

  async function dismiss(viewDay = false) {
    if (closing.current) return;
    closing.current = true;
    const sheet = dialog.current!;
    const from = getComputedStyle(sheet).transform;
    animation.current?.cancel();
    if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      animation.current = sheet.animate([{ transform: from }, { transform: "translateY(100%)" }], { duration: 220, easing: "cubic-bezier(.22,.7,.25,1)", fill: "forwards" });
      try { await animation.current.finished; } catch { return; }
    }
    sheet.close();
    if (viewDay) onViewDay();
    else onClose();
  }

  return <dialog
    ref={dialog}
    data-day-sheet
    aria-labelledby={heading}
    onCancel={event => { event.preventDefault(); void dismiss(); }}
    onClose={event => {
      // Strict Mode can queue a cleanup close event before reopening the same node.
      if (!event.currentTarget.open && !closing.current) onClose();
    }}
    onClickCapture={event => { if (closing.current) { event.preventDefault(); event.stopPropagation(); } }}
    onClick={event => {
      if (event.target !== event.currentTarget) return;
      const r = event.currentTarget.getBoundingClientRect();
      if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) void dismiss();
    }}
    className="fixed inset-x-0 bottom-0 top-auto m-0 max-h-[40dvh] w-full max-w-none overflow-hidden border-0 border-t border-[var(--border)] bg-[var(--card)] p-0 text-[var(--foreground)] shadow-[0_-5px_24px_#1e1b2e12] backdrop:bg-transparent open:flex open:flex-col"
  >
    <header className="flex shrink-0 items-center gap-2 border-b border-[var(--border)] bg-white px-[14px] py-[10px]">
      <div className="min-w-0 flex-1"><h2 id={heading} className="text-[15px] font-semibold">{dayjs(date).format("M月D日")} · 周{"日一二三四五六"[dayjs(date).day()]}</h2>
        <small className="block text-[11px] text-[var(--muted-foreground)]">{`${tasks.filter(p => p.state === "done").length}/${tasks.length} 任务 · ${items.length - tasks.length + events.length} 事件`}{isLoading ? "（加载中）" : error ? "（未完整加载）" : ""}</small>
      </div>
      <button type="button" className={tool} disabled={busy} onClick={onCreate}>＋ 任务</button>
      <button ref={closeButton} type="button" aria-label="关闭日期详情" className={tool} onClick={() => void dismiss()}>×</button>
    </header>
    <div data-sheet-body className="min-h-0 overflow-y-auto overscroll-contain px-[10px] pb-[10px] [&_button]:scroll-m-2 [&_input]:scroll-m-2">
      <div className="min-w-0 divide-y divide-[var(--border)]">{items.map(renderPlan)}</div>
      {!items.length && <p className="px-3 py-2 text-xs text-[var(--muted-foreground)]">这一天没有排期事项。</p>}
      <section aria-label="当天事件" className="px-3 py-2 text-xs">
        {isLoading && <p role="status">事件加载中…</p>}
        {error && <p role="alert">事件加载失败，未将数据当作空列表。</p>}
        {events.map(event => <article key={event.id} className="border-t border-[var(--border)] py-2">
          <p>{event.title}</p>
          <p className="text-[var(--muted-foreground)]">{event.start} / {event.end ?? event.start} · {event.type} · 事件</p>
          {event.note && <p className="whitespace-pre-wrap break-words">{event.note}</p>}
        </article>)}
      </section>
    </div>
  </dialog>;
}
