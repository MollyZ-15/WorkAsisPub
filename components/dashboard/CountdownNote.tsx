"use client";

import { useId, useRef, useState, type FormEvent } from "react";
import {
  COUNTDOWN_NAME_LIMIT,
  countdownDetail,
  countdownLabel,
  parseCountdown,
  type Countdown,
} from "@/lib/dashboard/countdown";
import { isValidDate } from "@/lib/date";
import DialogHeader, { dialogAction } from "@/components/ui/DialogHeader";
import Modal from "@/components/ui/Modal";

const fieldClass = "w-full min-w-0 rounded-[10px] border border-[var(--border)] bg-[var(--muted)] px-3 py-2 text-base outline-none focus:border-[var(--primary)]";

export default function CountdownNote({ initial, today }: { initial: Countdown; today: string }) {
  const headingId = useId();
  const formId = useId();
  const saving = useRef(false);
  const [editing, setEditing] = useState(false);
  const [countdown, setCountdown] = useState(initial);
  const [draft, setDraft] = useState(initial);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const remaining = countdownLabel(today, countdown.date);

  function open() {
    setDraft(countdown);
    setError("");
    setEditing(true);
  }

  function close() {
    const dirty = draft.name !== countdown.name || draft.date !== countdown.date;
    if (!saving.current && (!dirty || window.confirm("放弃尚未保存的倒数日修改？"))) setEditing(false);
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving.current) return;
    const value = parseCountdown(draft);
    if (!value) {
      setError("请填写有效的名称和目标日期");
      return;
    }
    saving.current = true;
    setPending(true);
    setError("");
    try {
      const response = await fetch("/api/settings/countdown", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(value),
      });
      const saved = parseCountdown(await response.json().catch(() => null));
      if (!response.ok || !saved) throw new Error("保存失败，请重试");
      setCountdown(saved);
      setEditing(false);
    } catch {
      setError("保存失败，请重试");
    } finally {
      saving.current = false;
      setPending(false);
    }
  }

  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        aria-label={`编辑倒数日：${countdown.name}，${remaining}`}
        onClick={open}
        className="relative flex max-w-[min(42vw,15rem)] cursor-pointer items-center gap-1 whitespace-nowrap rounded px-0.5 text-[11px] leading-4 text-[var(--muted-foreground)] tabular-nums after:absolute after:inset-x-0 after:-bottom-5 after:top-0 hover:text-[var(--primary-strong)] hover:underline focus-visible:outline-2 focus-visible:outline-[var(--primary)]"
      >
        <span className="min-w-0 truncate">{countdown.name}</span>
        <span aria-hidden="true">·</span>
        <span className="flex-none">{remaining}</span>
      </button>
      {editing && <Modal labelledBy={headingId} onCancel={close} mobileSheet>
        <DialogHeader id={headingId} title="编辑倒数日">
          <button type="button" disabled={pending} onClick={close} className={dialogAction.neutral}>取消</button>
          <button type="submit" form={formId} disabled={pending} className={dialogAction.primary}>{pending ? "保存中…" : "保存"}</button>
        </DialogHeader>
        <form id={formId} className="space-y-3 p-5" onSubmit={(event) => void save(event)}>
          <label className="block space-y-1 text-sm">
            <span className="text-[var(--muted-foreground)]">名称</span>
            <input
              data-dialog-focus
              type="text"
              required
              maxLength={COUNTDOWN_NAME_LIMIT}
              value={draft.name}
              disabled={pending}
              onChange={(event) => setDraft({ ...draft, name: event.target.value })}
              className={fieldClass}
            />
          </label>
          <label className="block space-y-1 text-sm">
            <span className="text-[var(--muted-foreground)]">目标日期</span>
            <input
              type="date"
              required
              max="9999-12-31"
              value={draft.date}
              disabled={pending}
              onChange={(event) => setDraft({ ...draft, date: event.target.value })}
              className={fieldClass}
            />
          </label>
          <p aria-live="polite" className="text-right text-xs text-[var(--muted-foreground)]">
            {isValidDate(draft.date) && countdownDetail(today, draft.date)}
          </p>
          {error && <p role="alert" className="text-xs text-red-600">{error}</p>}
        </form>
      </Modal>}
    </>
  );
}
