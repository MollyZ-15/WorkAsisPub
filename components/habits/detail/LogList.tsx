"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import dayjs from "dayjs";
import { Camera } from "lucide-react";
import type { HabitHistoryEntry } from "@/lib/stats/habits";
import { taskbookDayHref } from "@/lib/taskbook/context";
import QuantityEntry from "../QuantityEntry";

const WEEKDAYS = ["日", "一", "二", "三", "四", "五", "六"];

/** 一屏最多展示的条数，更早的滚动查看（每行约 35px） */
const VISIBLE_ROWS = 8;
const MAX_LIST_HEIGHT = `${VISIBLE_ROWS * 35}px`;

/** 最近打卡日志:日期 + 来源明细 + 备注 + 📷 标记(新的在前)。点行就地编辑备注/数量,点编辑区外保存并退出,Esc 取消。 */
export default function LogList({
  history,
  photoDates,
  completionNotesByDate = {},
  habitId,
  quantity,
  quantityRecordsByDate = {},
  onSaveNote,
  onQuantitySaved,
}: {
  history: HabitHistoryEntry[];
  /** 有打卡照片的日期集合 */
  photoDates: Set<string>;
  /** 每个日期的来源明细（如「不背单词：新学 20 词，复习 35 词」） */
  completionNotesByDate?: Record<string, string[]>;
  /** 习惯 id（历史数量纠正需要） */
  habitId?: string;
  /** 关联数量定义 id；有则编辑态里可改当日总量 */
  quantity?: string | null;
  quantityRecordsByDate?: Record<string, { total: number; sourceManaged: boolean }>;
  onSaveNote?: (date: string, note: string) => Promise<void>;
  onQuantitySaved?: () => Promise<void>;
}) {
  const [editingDate, setEditingDate] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const editBlockRef = useRef<HTMLDivElement>(null);

  const entries = history.slice().sort((a, b) => b.date.localeCompare(a.date));

  const openEditor = (entry: HabitHistoryEntry) => {
    setEditingDate(entry.date);
    setDraft(entry.note ?? "");
    setError(null);
  };
  const closeEditor = () => {
    if (saving) return;
    setEditingDate(null);
    setError(null);
  };
  const saveNote = async (date: string, original: string): Promise<boolean> => {
    if (saving || draft === original) return true;
    setSaving(true);
    setError(null);
    try {
      await onSaveNote?.(date, draft);
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : "备注保存失败");
      return false;
    } finally {
      setSaving(false);
    }
  };

  /** 点编辑区外任意处:保存并退出(只关自己,不打断随后点开的另一行)。无依赖数组,每次渲染重挂,闭包始终最新。 */
  useEffect(() => {
    if (editingDate === null) return;
    const onPointerDown = (event: PointerEvent) => {
      if (editBlockRef.current?.contains(event.target as Node)) return;
      const entry = entries.find((e) => e.date === editingDate);
      if (!entry) return;
      const date = entry.date;
      void saveNote(date, entry.note ?? "").then((ok) => {
        if (ok) setEditingDate((current) => (current === date ? null : current));
      });
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => document.removeEventListener("pointerdown", onPointerDown, true);
  });

  if (entries.length === 0) {
    return (
      <p className="text-sm text-[var(--muted-foreground)]">还没有打卡记录。</p>
    );
  }
  return (
    <ul
      className="divide-y divide-[var(--border)] overflow-y-auto"
      style={{ maxHeight: MAX_LIST_HEIGHT }}
    >
      {entries.map((e) => {
        const d = dayjs(e.date);
        const editing = editingDate === e.date;
        return (
          <li
            key={e.date}
            tabIndex={onSaveNote ? 0 : undefined}
            aria-label={onSaveNote ? `编辑 ${e.date} 记录` : undefined}
            title={onSaveNote ? "点击编辑备注/数量" : undefined}
            onClick={(event) => {
              if (!onSaveNote || editing) return;
              if ((event.target as HTMLElement).closest("a, button, input")) return;
              openEditor(e);
            }}
            onKeyDown={(event) => {
              if (!onSaveNote || editing) return;
              if (event.target !== event.currentTarget) return;
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                openEditor(e);
              }
            }}
            className="flex flex-wrap items-center gap-3 py-2 data-[editable]:cursor-pointer"
            {...(onSaveNote ? { "data-editable": true } : {})}
          >
            <Link
              href={taskbookDayHref(e.date)}
              title="查看当日安排"
              className="flex-none text-[12.5px] font-semibold tabular-nums hover:text-[var(--primary)] hover:underline"
            >
              {e.date}
            </Link>
            <span className="text-xs">{e.done ? "已完成" : "未完成"}</span>
            <span className="flex-none text-[11px] text-[var(--muted-foreground)]">
              周{WEEKDAYS[d.day()]}
            </span>
            {completionNotesByDate[e.date]?.map((line) => (
              <span key={line} className="break-words rounded bg-[var(--violet-soft)] px-1.5 py-0.5 text-[11px] text-[var(--primary-strong)]">
                {line}
              </span>
            ))}
            {e.note !== null && e.note !== "" && !editing && (
              <span className="min-w-0 flex-1 truncate text-[12.5px] text-[var(--muted-foreground)]">
                {e.note}
              </span>
            )}
            {photoDates.has(e.date) && (
              <Camera
                size={13}
                className="ml-auto flex-none text-[var(--primary)]"
                aria-label="有打卡照片"
              />
            )}
            {editing && (
              <div
                ref={editBlockRef}
                className="basis-full rounded-xl bg-[var(--muted)] p-3"
                onBlur={(event) => {
                  if (!event.currentTarget.contains(event.relatedTarget)) {
                    void saveNote(e.date, e.note ?? "");
                  }
                }}
              >
                <div className="flex items-center gap-2">
                  <input
                    aria-label={`${e.date} 备注`}
                    value={draft}
                    autoFocus
                    disabled={saving}
                    placeholder="备注"
                    onChange={(event) => setDraft(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") void saveNote(e.date, e.note ?? "");
                      if (event.key === "Escape") closeEditor();
                    }}
                    className="min-w-0 flex-1 rounded-lg border border-[var(--border)] bg-[var(--card)] px-3 py-2 text-sm"
                  />
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void saveNote(e.date, e.note ?? "").then((ok) => { if (ok) closeEditor(); })}
                    className="min-h-11 flex-none rounded-lg px-3 text-xs text-[var(--primary)] disabled:opacity-50"
                  >
                    完成
                  </button>
                </div>
                {quantity && habitId && (
                  <QuantityEntry
                    key={`${quantity}:${e.date}`}
                    name={quantity}
                    date={e.date}
                    total={quantityRecordsByDate[e.date]?.total}
                    historicalHabitId={habitId}
                    sourceManaged={quantityRecordsByDate[e.date]?.sourceManaged}
                    disabled={saving}
                    onBusyChange={setSaving}
                    onSaved={onQuantitySaved}
                  />
                )}
                {error && <p role="alert" className="mt-2 text-xs">{error}</p>}
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
