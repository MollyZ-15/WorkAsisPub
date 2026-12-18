import clsx from "clsx";
import { reviewArchiveMonth, reviewWeekDates } from "@/lib/review/period";

interface Item {
  id: string;
  kind: "week" | "month" | "year";
  excerpt: string;
}

export default function ReviewArchive({
  items,
  error,
  selectedId,
  disabled,
  onSelect,
}: {
  items?: Item[];
  error: boolean;
  selectedId: string;
  disabled: boolean;
  onSelect: (item: Item) => void;
}) {
  const selectedMonth = reviewArchiveMonth(selectedId);
  const years = [...new Set(items?.map((item) => reviewArchiveMonth(item.id).slice(0, 4)))]
    .sort()
    .reverse();
  const entry = (item: Item) => (
    <button
      key={item.id}
      type="button"
      disabled={disabled}
      onClick={() => onSelect(item)}
      aria-current={item.id === selectedId ? "true" : undefined}
      className={clsx(
        "mb-1.5 w-full rounded-[10px] border bg-[var(--card)] px-3 py-2 text-left disabled:opacity-40",
        item.id === selectedId
          ? "border-[var(--primary)]"
          : "border-[var(--border)]",
      )}
    >
      <span className="block text-xs font-semibold">
        {item.id}{" "}
        {item.kind === "year" ? "年" : item.kind === "month" ? "月" : "周"}复盘
      </span>
      <span className="mt-0.5 block truncate text-[11px] text-[var(--muted-foreground)]">
        {item.excerpt}
      </span>
    </button>
  );
  return (
    <aside className="flex-none md:w-56">
      <h2 className="mb-2 text-xs font-semibold text-[var(--muted-foreground)]">
        历史复盘
      </h2>
      {error ? (
        <p role="alert" className="text-xs text-red-600">
          历史加载失败，请刷新重试。
        </p>
      ) : !items ? (
        <p className="text-xs">加载中…</p>
      ) : !items.length ? (
        <p className="text-xs text-[var(--muted-foreground)]">
          确认保存后会出现在这里
        </p>
      ) : (
        years.map((year) => {
          const entries = items.filter((item) => reviewArchiveMonth(item.id).startsWith(year))
            .map(item => ({ item, date: reviewWeekDates(item.id).at(-1) ?? item.id }))
            .sort((a, b) => b.date.localeCompare(a.date) || b.item.id.localeCompare(a.item.id))
            .map(({ item }) => item);
          const months = [
            ...new Set(
              entries
                .filter((item) => item.kind !== "year")
                .map((item) => reviewArchiveMonth(item.id)),
            ),
          ];
          return (
            <details
              key={year}
              open={selectedMonth.startsWith(year)}
              className="mb-3"
            >
              <summary className="mb-2 cursor-pointer text-sm font-bold">
                {year} 年
              </summary>
              {entries.filter((item) => item.kind === "year").map(entry)}
              {months.map((month) => (
                <details
                  key={month}
                  open={month === selectedMonth}
                  className="ml-2"
                >
                  <summary className="mb-2 cursor-pointer text-xs font-semibold text-[var(--muted-foreground)]">
                    {Number(month.slice(5))} 月
                  </summary>
                  {entries
                    .filter(
                      (item) =>
                        item.kind !== "year" && reviewArchiveMonth(item.id) === month,
                    )
                    .map(entry)}
                </details>
              ))}
            </details>
          );
        })
      )}
    </aside>
  );
}
