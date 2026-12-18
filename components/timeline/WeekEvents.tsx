"use client";

import { useEvents } from "@/lib/hooks/useEvents";

/** 周视图事件长条:多日事件按 start..end 渲染跨天条(截断到可见周),单日事件为 start 日标记。 */
export default function WeekEvents({ days }: { days: string[] }) {
  const start = days[0];
  const end = days[days.length - 1];
  const { events, error } = useEvents(start, end);
  if (error) {
    return (
      <p role="alert" className="mb-3 text-xs text-red-600">
        事件加载失败，请刷新重试。
      </p>
    );
  }
  if (events.length === 0) return null;
  // 可见周内位置:start 之前 → 第 1 列;end 之后 → 最后一列
  const column = (date: string) =>
    date < start ? 0 : date > end ? days.length - 1 : days.indexOf(date);
  const bars = events
    .map((event) => {
      const from = column(event.start);
      const to = column(event.end ?? event.start);
      return { event, from, span: to - from + 1 };
    })
    .sort((a, b) => a.from - b.from || b.span - a.span);
  return (
    <section aria-label="本周事件" className="mb-3">
      <div className="grid grid-cols-7 gap-1 text-center text-[10px] tabular-nums text-[var(--muted-foreground)]">
        {days.map((d) => (
          <span key={d}>{d.slice(5)}</span>
        ))}
      </div>
      <div className="mt-1 grid grid-cols-7 gap-x-1 gap-y-0.5">
        {bars.map(({ event, from, span }) => (
          <div
            key={event.id}
            title={`${event.title} · ${event.start}${event.end && event.end !== event.start ? `~${event.end}` : ""}`}
            style={{ gridColumn: `${from + 1} / span ${span}` }}
            className="min-w-0 truncate rounded-md bg-[var(--violet-faint)] px-1.5 py-0.5 text-[11px] text-[var(--primary)]"
          >
            {event.title}
          </div>
        ))}
      </div>
    </section>
  );
}
