"use client";

import type { StreamActivity } from "@/lib/agent/stream-events";
import { useId, useRef, useState } from "react";
import type { AddBookPayload, Book, BookPatch, BookStatus } from "@/lib/hooks/useLibrary";
import DialogHeader, { dialogAction } from "@/components/ui/DialogHeader";
import Modal from "@/components/ui/Modal";

const STATUS_OPTIONS: Array<{ value: BookStatus; label: string }> = [
  { value: "reading", label: "在读" },
  { value: "want", label: "想读" },
  { value: "done", label: "读完" },
];

type Props = { onClose: () => void } & (
  { initial?: undefined; onSave: (payload: AddBookPayload, onActivity?: (activity: StreamActivity) => void) => Promise<unknown> } |
  { initial: Book; onSave: (payload: BookPatch) => Promise<unknown> }
);
const field = "w-full rounded-[10px] border border-[var(--border)] bg-[var(--muted)] px-3 py-2 text-[13.5px] outline-none focus:border-[var(--primary)]";

export default function AddBookDialog(props: Props) {
  const { initial, onClose } = props;
  const [title, setTitle] = useState(initial?.title ?? "");
  const [status, setStatus] = useState<BookStatus>(initial?.status ?? "reading");
  const [goal, setGoal] = useState(initial?.goal ?? "");
  const [author, setAuthor] = useState(initial?.author ?? "");
  const [year, setYear] = useState(initial?.year?.toString() ?? "");
  const [cover, setCover] = useState(initial?.cover ?? "");
  const pending = useRef(false);
  const [saving, setSaving] = useState(false);
  const [progress, setProgress] = useState("");
  const [error, setError] = useState<string | null>(null);
  const headingId = useId();
  const formId = useId();
  const dirty = title !== (initial?.title ?? "") || status !== (initial?.status ?? "reading") ||
    goal !== (initial?.goal ?? "") || author !== (initial?.author ?? "") ||
    year !== (initial?.year?.toString() ?? "") || cover !== (initial?.cover ?? "");
  const close = () => {
    if (!pending.current && (!dirty || window.confirm("放弃尚未保存的书籍修改？"))) onClose();
  };

  const save = async () => {
    if (pending.current) return;
    if (title.trim() === "") {
      setError("书名不能为空");
      return;
    }
    pending.current = true;
    setSaving(true);
    setError(null);
    setProgress("");
    try {
      if (props.initial) {
        const original = props.initial;
        const bookYear = year ? Number(year) : null;
        await props.onSave({
          ...(status !== original.status ? { status } : {}),
          ...(goal.trim() !== (original.goal ?? "") ? { goal: goal.trim() } : {}),
          ...(author.trim() !== (original.author ?? "") ? { author: author.trim() } : {}),
          ...(cover.trim() !== (original.cover ?? "") ? { cover: cover.trim() } : {}),
          ...(bookYear !== (original.year ?? null) ? { year: bookYear } : {}),
        });
      } else {
        await props.onSave({
          title: title.trim(),
          status,
          ...(goal.trim() ? { goal: goal.trim() } : {}),
          ...(author.trim() ? { author: author.trim() } : {}),
          ...(cover.trim() ? { cover: cover.trim() } : {}),
          ...(year ? { year: Number(year) } : {}),
        }, activity => setProgress(activity.phase === "finished" || activity.phase === "output" ?
          "正在核对图书信息" : `AI 正在补全图书信息（${Math.floor(activity.elapsedMs / 1000)} 秒）`));
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存失败");
    } finally {
      pending.current = false;
      setSaving(false);
    }
  };

  return (
    <Modal labelledBy={headingId} onCancel={close} mobileSheet>
      <DialogHeader id={headingId} title={initial ? "编辑书籍资料" : "添加书籍"}>
        <button type="button" disabled={saving} onClick={close} className={dialogAction.neutral}>取消</button>
        <button type="submit" form={formId} disabled={saving || (!!initial && !dirty)} className={dialogAction.primary}>{saving ? "保存中…" : initial ? "保存" : "添加"}</button>
      </DialogHeader>
      <form id={formId} className="p-5" onSubmit={event => { event.preventDefault(); void save(); }}>
        {saving && progress && <p role="status" aria-live="polite" className="mb-3 text-xs">{progress}</p>}
        {error !== null && <p role="alert" className="mb-3 text-xs text-red-600">{error}</p>}
        <fieldset disabled={saving}>
        <label className="mb-3 block">
          <span className="mb-1 block text-xs font-semibold text-[var(--muted-foreground)]">
            书名
          </span>
          <input
            data-dialog-focus={initial ? undefined : ""}
            readOnly={!!initial}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="作者、年份、封面由 AI 自动补全"
            className={field}
          />
        </label>

        <div className="mb-3">
          <span className="mb-1 block text-xs font-semibold text-[var(--muted-foreground)]">
            状态
          </span>
          <div className="flex gap-1 rounded-full bg-[var(--muted)] p-1">
            {STATUS_OPTIONS.map((o) => (
              <button
                key={o.value}
                type="button"
                onClick={() => setStatus(o.value)}
                className={
                  status === o.value
                    ? "flex-1 rounded-full bg-[var(--card)] py-1 text-xs font-semibold text-[var(--primary-strong)] shadow-sm"
                    : "flex-1 rounded-full py-1 text-xs font-semibold text-[var(--muted-foreground)]"
                }
              >
                {o.label}
              </button>
            ))}
          </div>
        </div>

        <label className="mb-4 block">
          <span className="mb-1 block text-xs font-semibold text-[var(--muted-foreground)]">
            关联目标(可选)
          </span>
          <input
            value={goal}
            onChange={(e) => setGoal(e.target.value)}
            placeholder="如:今年读12本书"
            className={field}
          />
        </label>
        <details open={initial ? true : undefined} className="text-xs">
          <summary className="cursor-pointer py-2 font-semibold">作者、年份与封面</summary>
          <div className="grid gap-2">
            <label>作者<input data-dialog-focus={initial ? "" : undefined} className={field} value={author} onChange={event => setAuthor(event.target.value)} /></label>
            <label>年份<input type="number" min={0} max={9999} step={1} className={field} value={year} onChange={event => setYear(event.target.value)} /></label>
            <label>封面网址<input className={field} value={cover} onChange={event => setCover(event.target.value)} /></label>
          </div>
        </details>
        </fieldset>
      </form>
    </Modal>
  );
}
