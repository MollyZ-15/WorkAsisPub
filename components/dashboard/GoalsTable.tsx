"use client";

import { Children, useState, type ReactNode } from "react";
import { ArrowDown, ArrowUp } from "lucide-react";

type SortRow = { title: string; category: string; priority: number; progress: number };
type SortKey = keyof SortRow;

export default function GoalsTable({ rows, children }: { rows: SortRow[]; children: ReactNode }) {
  const [sort, setSort] = useState<{ key: SortKey; direction: "asc" | "desc" }>({
    key: "priority", direction: "desc",
  });
  const rowChildren = Children.toArray(children);
  const indices = rows.map((_, index) => index).sort((a, b) => {
    const left = rows[a][sort.key];
    const right = rows[b][sort.key];
    const comparison = typeof left === "string" && typeof right === "string"
      ? left.localeCompare(right)
      : Number(left) - Number(right);
    return (sort.direction === "asc" ? comparison : -comparison) || a - b;
  });
  function header(key: SortKey, label: string, className: string) {
    const active = sort.key === key;
    const Indicator = sort.direction === "asc" ? ArrowUp : ArrowDown;
    return (
      <span className={className}>
        <button
          type="button"
          className="inline-flex items-center gap-0.5 text-left hover:text-[var(--foreground)] focus-visible:outline-2 focus-visible:outline-[var(--primary)]"
          aria-label={`${label}${active ? `，当前${sort.direction === "asc" ? "升序" : "降序"}` : "，点击排序"}`}
          onClick={() => setSort((current) => ({
            key,
            direction: current.key === key
              ? current.direction === "asc" ? "desc" : "asc"
              : key === "title" || key === "category" ? "asc" : "desc",
          }))}
        >
          {label}{active && <Indicator size={10} aria-hidden="true" />}
        </button>
      </span>
    );
  }
  return (
    <div className="@container">
      <div className="flex items-center gap-2 border-b border-[var(--border)] pb-1.5 pr-9 text-[10.5px] font-semibold text-[#B7B3C6] @xl:gap-3">
        <span className="w-[22px] flex-none" />
        {header("title", "目标", "min-w-0 flex-1 @xl:w-36 @xl:flex-none @4xl:w-40")}
        {header("category", "分类", "hidden w-[72px] flex-none @xl:block")}
        {header("progress", "完成度", "min-w-[64px] max-w-[380px] flex-[1.5]")}
        <span className="hidden w-20 flex-none text-right @xl:block @4xl:w-24">数值</span>
        {header("priority", "优先级", "hidden w-[56px] flex-none @3xl:block")}
        <span className="w-[76px] flex-none @4xl:w-[104px]">奖励</span>
        <span className="hidden w-[88px] flex-none @3xl:block">状态</span>
      </div>
      <div className="divide-y divide-[var(--muted)]">
        {indices.map((index) => rowChildren[index])}
      </div>
    </div>
  );
}
