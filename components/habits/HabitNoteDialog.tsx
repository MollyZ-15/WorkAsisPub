"use client";

import { useEffect, useRef, useState } from "react";
import { useHabits } from "@/lib/hooks/useHabits";

export default function HabitNoteDialog({ habitId, displayName, date, initialNote = "", editing = false, onClose, onSave }: {
  habitId: string;
  displayName: string;
  date: string;
  initialNote?: string;
  editing?: boolean;
  onClose: () => void;
  onSave?: (note: string) => Promise<void>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const saving = useRef(false);
  const [note, setNote] = useState(initialNote);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { saveNote } = useHabits(date);

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  const close = () => {
    if (!saving.current) onClose();
  };

  const save = async () => {
    if (saving.current || (!editing && !note.trim())) return;
    saving.current = true;
    setPending(true);
    setError(null);
    try {
      if (onSave) await onSave(note.trim());
      else await saveNote(habitId, note.trim());
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存失败，请重试");
    } finally {
      saving.current = false;
      setPending(false);
    }
  };

  return (
    <dialog
      ref={dialog}
      aria-labelledby="habit-note-title"
      aria-describedby="habit-note-description"
      onCancel={(event) => { event.preventDefault(); close(); }}
      onClick={(event) => { if (event.target === event.currentTarget) close(); }}
      className="fixed inset-0 m-auto max-h-[85dvh] w-[calc(100%_-_2rem)] max-w-sm overflow-y-auto rounded-[20px] border border-[var(--border)] bg-[var(--card)] p-0 text-[var(--foreground)] shadow-xl backdrop:bg-black/30"
    >
      <form className="p-5" onSubmit={(event) => { event.preventDefault(); void save(); }}>
        <div className="sticky top-0 z-10 mb-3 flex justify-end gap-2 bg-[var(--card)] pb-2">
          <button type="button" disabled={pending} onClick={close} className="min-h-11 rounded-xl px-4 text-sm text-[var(--muted-foreground)] hover:bg-[var(--muted)] disabled:opacity-50">{editing ? "取消" : "跳过"}</button>
          <button type="submit" disabled={pending || (!editing && !note.trim())} className="min-h-11 rounded-xl bg-[var(--primary-strong)] px-4 text-sm font-semibold text-[var(--card)] disabled:opacity-50">{pending ? "保存中…" : "保存记录"}</button>
        </div>
        <p className="mb-2 text-xs font-semibold text-[var(--primary-strong)]">{editing ? "纠正备注" : "打卡成功"} · {date}</p>
        <h2 id="habit-note-title" className="text-lg font-bold">{displayName}，记录一下？</h2>
        <p id="habit-note-description" className="mt-1 text-xs leading-relaxed text-[var(--muted-foreground)]">{editing ? "仅修改此日期的备注，不改变完成状态或来源。留空保存可清除备注。" : "写下今天的内容或感受，也可以直接跳过，打卡已保留。"}</p>
        <label htmlFor="habit-note" className="mt-4 mb-2 block text-xs font-semibold">打卡记录（选填）</label>
        <textarea
          id="habit-note"
          autoFocus
          rows={4}
          value={note}
          disabled={pending}
          onChange={(event) => setNote(event.target.value)}
          placeholder="今天做了什么？感觉怎么样？"
          className="w-full resize-none rounded-xl border border-[var(--border)] bg-[var(--muted)] p-3 text-sm outline-none focus:border-[var(--primary)] focus:ring-1 focus:ring-[var(--primary)]"
        />
        {error && <p role="alert" className="mt-2 text-xs">{error}</p>}
      </form>
    </dialog>
  );
}
