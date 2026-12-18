"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import clsx from "clsx";
import dayjs from "dayjs";
import { Check, ImagePlus, Pencil, Plus } from "lucide-react";
import IconChip from "@/components/ui/IconChip";
import type { HabitViewItem } from "@/lib/hooks/useHabits";
import type { MediaItem } from "@/lib/hooks/useMedia";
import { freqLabel } from "./freq";
import QuantityEntry from "./QuantityEntry";
import { completionLockReason } from "@/lib/habits/completion-sources";

function statsLine(h: HabitViewItem): string {
  if (h.freq === "daily") {
    return `连续 ${h.streak} 天 · 本月 ${Math.round(h.monthRate * 100)}%`;
  }
  if (h.weekTarget !== undefined) {
    const done = h.week.filter(Boolean).length;
    return `本周 ${done}/${h.weekTarget} · 连续 ${h.streak} 周 · 本月 ${Math.round(h.monthRate * 100)}%`;
  }
  // 每月型:monthRate 是本月是否达标(0/1),不贴百分比
  return `连续 ${h.streak} 月 · 本月${h.monthRate >= 1 ? "已达标" : "未达标"}`;
}

export default function HabitCard({
  habit,
  photos,
  onToggle,
  onEdit,
  onSaveNote,
  onUploadPhoto,
  detailHref,
  onQuantitySaved,
}: {
  habit: HabitViewItem;
  photos: MediaItem[];
  onToggle: () => void | Promise<void>;
  onEdit: () => void;
  onSaveNote: (note: string) => Promise<void>;
  onUploadPhoto: (file: File) => Promise<void>;
  detailHref?: string;
  onQuantitySaved?: () => Promise<void>;
}) {
  const [noteOpen, setNoteOpen] = useState(false);
  const [note, setNote] = useState("");
  const [savingNote, setSavingNote] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState("");
  const [actionError, setActionError] = useState("");
  const [toggling, setToggling] = useState(false);
  const toggleLock = useRef(false);
  const retryPhoto = useRef<File | undefined>(undefined);
  const fileInput = useRef<HTMLInputElement>(null);
  const todayIdx = (dayjs().day() + 6) % 7;
  const lockReason = completionLockReason(habit.completionSources);

  const saveNote = async () => {
    const text = note.trim();
    if (text === "" || savingNote) return;
    setSavingNote(true);
    try {
      await onSaveNote(text);
      setNote("");
      setNoteOpen(false);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "备注保存失败");
    } finally {
      setSavingNote(false);
    }
  };

  const pickPhoto = () => fileInput.current?.click();

  const handleFile = async (file: File | undefined) => {
    if (!file || uploading) return;
    setUploading(true);
    setUploadError("");
    try {
      retryPhoto.current = file;
      await onUploadPhoto(file);
      retryPhoto.current = undefined;
      if (fileInput.current) fileInput.current.value = "";
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : "上传失败");
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="relative isolate min-w-0 rounded-[18px] border border-[var(--border)] bg-[var(--card)] p-4 shadow-[0_4px_20px_rgba(140,124,240,0.06)] [&_button]:relative [&_button]:z-10 [&_input]:relative [&_input]:z-10">
      <div className="mb-3 flex items-center gap-2.5">
        <Link
          href={detailHref ?? `/habits/${encodeURIComponent(habit.id)}`}
          className="flex min-w-0 flex-1 items-center gap-2.5 rounded-[10px] transition-colors after:absolute after:inset-0 after:rounded-[18px] focus-visible:outline-2 focus-visible:outline-[var(--primary)] hover:bg-[var(--violet-faint)]"
        >
          <IconChip name={habit.icon} tint={habit.iconTint} size={34} />
          <div className="min-w-0 flex-1">
            <p className="truncate text-[14px] font-bold">{habit.name}</p>
            <p className="text-[11px] text-[var(--muted-foreground)]">
              {habit.weekdays?.length
                ? `每周${habit.weekdays.map(day => "一二三四五六日"[day]).join("、")}`
                : habit.monthdays?.length
                  ? `每月${habit.monthdays.join("、")}号`
                  : freqLabel(habit.freq)}
            </p>
          </div>
        </Link>
        <button
          type="button"
          onClick={onEdit}
          aria-label={`编辑${habit.name}`}
          className="text-[var(--muted-foreground)] transition-colors hover:text-[var(--primary)]"
        >
          <Pencil size={15} />
        </button>
        <button
          type="button"
          disabled={toggling || !!lockReason}
          title={lockReason || undefined}
          onClick={async () => {
            if (toggleLock.current || lockReason) return;
            toggleLock.current = true;
            setToggling(true);
            setActionError("");
            try {
              await onToggle();
              if (!habit.doneToday && habit.promptForNote) setNoteOpen(true);
            } catch (err) { setActionError(err instanceof Error ? err.message : "打卡失败"); }
            finally { toggleLock.current = false; setToggling(false); }
          }}
          aria-pressed={habit.doneToday}
          aria-label={lockReason || (habit.doneToday ? `取消打卡${habit.name}` : `打卡${habit.name}`)}
          className={clsx(
            "flex h-[46px] w-[46px] flex-none items-center justify-center rounded-full transition-transform active:scale-90",
            habit.doneToday
              ? "bg-[var(--primary)] text-white"
              : "border-2 border-dashed border-[var(--border)] bg-[var(--card)] text-[var(--muted-foreground)]"
          )}
        >
          {habit.doneToday ? (
            <Check size={20} strokeWidth={3} />
          ) : (
            <Plus size={20} />
          )}
        </button>
      </div>

      {habit.quantity && <QuantityEntry name={habit.quantity} total={habit.quantityTotal} onSaved={onQuantitySaved} />}
      {lockReason && <p className="mb-2 text-[11px] text-[var(--muted-foreground)]">{lockReason}</p>}
      {actionError && <p role="alert" className="mt-2 text-xs text-red-500">{actionError}</p>}

      <div className="mb-2 flex flex-wrap items-center gap-1.5">
        {habit.week.map((done, i) => (
          <span
            key={i}
            className={clsx(
              "size-2.5 shrink-0 rounded-full",
              done ? "bg-[var(--primary)]" : "bg-[var(--muted)]",
              i === todayIdx && "ring-1 ring-[var(--primary)] ring-offset-1"
            )}
          />
        ))}
        <span className="ml-auto text-[11px] text-[var(--muted-foreground)]">
          {statsLine(habit)}
        </span>
      </div>

      {habit.doneToday && (
        <div className="mt-1 flex items-center gap-3">
          {!noteOpen && (
            <button
              type="button"
              onClick={() => setNoteOpen(true)}
              className="text-[11px] text-[var(--muted-foreground)] underline decoration-dotted underline-offset-2"
            >
              补一句备注
            </button>
          )}
          <button
            type="button"
            onClick={pickPhoto}
            disabled={uploading}
            aria-label={`为${habit.name}传照片`}
            className="flex items-center gap-1 text-[11px] text-[var(--muted-foreground)] transition-colors hover:text-[var(--primary)] disabled:opacity-50"
          >
            <ImagePlus size={13} />
            {uploading ? "上传中…" : "传照片"}
          </button>
          <input
            ref={fileInput}
            type="file"
            accept="image/jpeg,image/png,image/webp,image/gif,image/heic,image/heif"
            className="hidden"
            onChange={(e) => void handleFile(e.target.files?.[0])}
          />
        </div>
      )}
      {uploadError !== "" && (
        <p role="alert" className="mt-1 text-[11px] text-red-500">{uploadError} <button type="button" disabled={uploading} onClick={() => void handleFile(retryPhoto.current)}>重试上传</button></p>
      )}
      {photos.length > 0 && (
        <div className="mt-2 flex gap-2 overflow-x-auto">
          {photos.map((p) => (
            // eslint-disable-next-line @next/next/no-img-element -- 附件接口走会话鉴权,next/image 优化器不带 cookie
            <img
              key={p.path}
              src={p.url}
              alt={`${habit.name}打卡照片`}
              className="h-14 w-14 flex-none rounded-[10px] border border-[var(--border)] object-cover"
            />
          ))}
        </div>
      )}
      {noteOpen && (
        <div className="mt-2 flex gap-2">
          <input
            autoFocus
            value={note}
            onChange={(e) => setNote(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void saveNote();
            }}
            placeholder="如:今天练背"
            className="min-w-0 flex-1 rounded-[8px] border border-[var(--border)] bg-[var(--muted)] px-2.5 py-1.5 text-[12.5px] outline-none focus:border-[var(--primary)]"
          />
          <button
            type="button"
            onClick={saveNote}
            disabled={savingNote || note.trim() === ""}
            className="flex-none rounded-full bg-[var(--primary)] px-3 py-1.5 text-[11px] font-semibold text-white disabled:opacity-50"
          >
            存
          </button>
          <button type="button" disabled={savingNote} onClick={() => setNoteOpen(false)} className="text-xs text-[var(--muted-foreground)]">跳过</button>
        </div>
      )}
    </div>
  );
}
