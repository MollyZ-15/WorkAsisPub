"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Check, icons } from "lucide-react";
import clsx from "clsx";
import IconChip from "@/components/ui/IconChip";
import { DEFAULT_ICON_TINT, TINTS, TINT_COLORS } from "@/components/ui/tints";

/** 中文关键词 → 推荐图标(新建习惯时按名称自动推荐) */
const KEYWORD_ICONS: Array<[string, string]> = [
  ["运动", "dumbbell"],
  ["健身", "dumbbell"],
  ["跑步", "footprints"],
  ["散步", "footprints"],
  ["瑜伽", "flower-2"],
  ["阅读", "book-open"],
  ["读书", "book-open"],
  ["画", "palette"],
  ["单词", "languages"],
  ["英语", "languages"],
  ["雅思", "languages"],
  ["学习", "graduation-cap"],
  ["写作", "pen-line"],
  ["日记", "pen-line"],
  ["喝水", "glass-water"],
  ["早睡", "moon"],
  ["睡眠", "moon"],
  ["冥想", "brain"],
  ["练琴", "music"],
  ["音乐", "music"],
  ["摄影", "camera"],
  ["拍照", "camera"],
  ["攒钱", "piggy-bank"],
  ["储蓄", "piggy-bank"],
  ["做饭", "chef-hat"],
  ["护肤", "sparkles"],
];

function toKebab(pascal: string): string {
  return pascal.replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase();
}

const ALL_ICONS: string[] = Object.keys(icons).map(toKebab).sort();

/** 按习惯名称推荐候选图标(关键词命中)。 */
export function suggestIcons(habitName: string): string[] {
  const out: string[] = [];
  for (const [keyword, icon] of KEYWORD_ICONS) {
    if (habitName.includes(keyword) && !out.includes(icon)) out.push(icon);
  }
  return out;
}

export default function IconPicker({
  value,
  suggestFor,
  onChange,
  tint = DEFAULT_ICON_TINT,
  onTintChange,
}: {
  value: string;
  /** 用于关键词推荐的习惯名称 */
  suggestFor: string;
  onChange: (name: string) => void;
  tint?: string;
  onTintChange: (tint: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState({ top: 0, left: 0 });
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const popover = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => { if (open) search.current?.focus(); }, [open]);
  const suggestions = useMemo(() => suggestIcons(suggestFor), [suggestFor]);
  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (q === "") return [...suggestions, ...ALL_ICONS.filter(n => !suggestions.includes(n))];
    return ALL_ICONS.filter((n) => n.includes(q));
  }, [query, suggestions]);
  const pages = Math.max(1, Math.ceil(results.length / 96));

  const renderGrid = (names: string[]) => (
    <div className="grid grid-cols-8 gap-1.5">
      {names.map((n) => (
        <button
          key={n}
          type="button"
          title={n}
          aria-label={n}
          aria-pressed={value === n}
          onClick={() => { onChange(n); popover.current?.hidePopover(); trigger.current?.focus(); }}
          className={clsx(
            "relative flex items-center justify-center rounded-[10px] p-1 focus-visible:outline-2 focus-visible:outline-[var(--primary)]",
            value === n
              ? "bg-[var(--muted)] shadow-sm"
              : "hover:bg-[var(--muted)]"
          )}
        >
          <IconChip name={n} tint={tint} size={30} />
          {value === n && <Check aria-hidden="true" className="absolute bottom-0 right-0 size-3 rounded-full bg-[var(--card)]" />}
        </button>
      ))}
    </div>
  );

  return (
    <div>
      <div className="mb-2 flex items-center gap-2">
        <button type="button" ref={trigger} aria-label="当前图标预览" aria-haspopup="dialog" aria-expanded={open}
          aria-controls={id} popoverTarget={id}
          className="shrink-0 rounded-[10px] p-1 hover:bg-[var(--muted)] focus-visible:outline-2 focus-visible:outline-[var(--primary)]"
          onClick={() => {
            if (open) return;
            const rect = trigger.current!.getBoundingClientRect();
            setPosition({ left: Math.max(8, Math.min(rect.left, window.innerWidth - 352)), top: Math.max(8, Math.min(rect.bottom + 6, window.innerHeight - 368)) });
            setQuery(""); setPage(0);
          }}>
          <IconChip name={value} tint={tint} size={32} />
        </button>
        <div className="flex items-center gap-1" role="group" aria-label="图标颜色">
          {TINTS.map((color, index) => (
            <button key={color} type="button" aria-label={["橙色", "蓝色", "粉色", "绿色", "紫色", "琥珀色"][index]}
              aria-pressed={tint === color} onClick={() => onTintChange(color)}
               className={clsx("flex size-7 shrink-0 items-center justify-center rounded-full transition-transform hover:scale-110 focus-visible:outline-2 focus-visible:outline-[var(--primary)]", tint === color && "scale-110 shadow-sm")}
               style={{ background: TINT_COLORS[color].bg, color: TINT_COLORS[color].fg, boxShadow: tint === color ? "inset 0 2px 2px #ffffffcc, 0 2px 5px #00000012" : undefined }}>
               {tint === color && <Check aria-hidden="true" className="size-3.5" strokeWidth={3} />}
            </button>
          ))}
        </div>
      </div>
      <div id={id} ref={popover} popover="auto" role="dialog" aria-label="选择图标"
        className="fixed m-0 w-[344px] max-w-[calc(100vw-16px)] overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--card)] p-3 text-[var(--foreground)] shadow-lg"
        style={{ ...position, maxHeight: "calc(100dvh - 16px)" }}
        onToggle={event => {
          const visible = event.newState === "open";
          setOpen(visible);
          if (visible) { search.current?.focus(); scroller.current?.scrollTo(0, 0); }
        }}
        onKeyDown={event => {
          if (event.key === "Escape") {
            event.preventDefault(); event.stopPropagation();
            popover.current?.hidePopover(); trigger.current?.focus();
          }
        }}>
      {open && <>
      <input
        ref={search}
        aria-label="搜索图标"
        value={query}
        onChange={(e) => { setQuery(e.target.value); setPage(0); scroller.current?.scrollTo(0, 0); }}
        placeholder="搜索 lucide 图标(英文,如 book / dumbbell)"
        className="mb-2 w-full rounded-[10px] border border-[var(--border)] bg-[var(--muted)] px-3 py-2 text-[13px] outline-none focus:border-[var(--primary)]"
      />
      <div ref={scroller} className="h-[240px] max-h-[calc(100dvh-140px)] overflow-y-auto overscroll-contain">
      {query.trim() === "" && page === 0 && suggestions.length > 0 && <p className="mb-1 text-[11px] text-[var(--muted-foreground)]">推荐优先 · 全部图标</p>}
      {results.length > 0 && renderGrid(results.slice(page * 96, (page + 1) * 96))}
      {query.trim() !== "" && results.length === 0 && (
        <p className="text-[12px] text-[var(--muted-foreground)]">没有匹配的图标</p>
      )}
      </div>
      <div className="mt-2 flex items-center justify-between text-xs">
        <button type="button" disabled={page === 0} className="rounded-lg p-2 disabled:opacity-40" onClick={() => { setPage(page - 1); scroller.current?.scrollTo(0, 0); }}>上一页</button>
        <span role="status">{page + 1} / {pages}</span>
        <button type="button" disabled={page + 1 >= pages} className="rounded-lg p-2 disabled:opacity-40" onClick={() => { setPage(page + 1); scroller.current?.scrollTo(0, 0); }}>下一页</button>
      </div>
      </>}
      </div>
    </div>
  );
}
