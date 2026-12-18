"use client";

import dayjs from "dayjs";
import { useEvents, type EventItem } from "@/lib/hooks/useEvents";

/** 今日视图顶部「进行中事件」区块:仅展示 ongoing 事件,点击进入编辑。无进行中事件时不渲染。 */
export default function OngoingEvents({
  today,
  onEdit,
}: {
  today: string;
  onEdit: (event: EventItem) => void;
}) {
  const { events, error } = useEvents(today, today);
  const ongoing = events.filter((e) => e.ongoing);
  if (error) {
    return (
      <p role="alert" className="text-xs text-red-600">
        进行中事件加载失败。
      </p>
    );
  }
  if (ongoing.length === 0) return null;
  return (
    <section
      aria-label="进行中事件"
      className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-4"
    >
      <h3 className="mb-2 text-sm font-medium">进行中事件</h3>
      <ul className="space-y-1">
        {ongoing.map((e) => {
          const total = dayjs(e.end ?? e.start).diff(e.start, "day") + 1;
          const nth = Math.min(dayjs(today).diff(e.start, "day") + 1, total);
          return (
            <li key={e.id}>
              <button
                type="button"
                onClick={() => onEdit(e)}
                className="flex w-full items-center gap-2 rounded-xl px-2 py-1.5 text-left text-xs hover:bg-[var(--muted)]"
              >
                <span className="font-medium">「{e.title}」</span>
                <span className="text-[var(--muted-foreground)]">
                  {total > 1 ? `第 ${nth} 天/共 ${total} 天` : "今天"}
                </span>
                <span className="ml-auto rounded-full border border-[var(--border)] px-2 py-0.5 text-[10px] text-[var(--muted-foreground)]">
                  {e.type}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
