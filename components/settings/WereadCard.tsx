"use client";

import { useEffect, useRef, useState } from "react";
import type { IntegrationCard } from "@/lib/hooks/useIntegrations";
import CardShell from "./CardShell";
import WereadApiKey from "./WereadApiKey";
import { LibraryProgressSummary, LibrarySyncSettings } from "./LibrarySyncSettings";

export default function WereadCard({
  card,
  refresh,
}: {
  card: IntegrationCard;
  refresh: () => Promise<unknown>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const writing = useRef(false);

  function onBusyChange(active: boolean) {
    writing.current = active;
    setBusy(active);
  }

  useEffect(() => {
    if (!open) return;
    const element = dialog.current;
    element?.showModal();
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      element?.close();
      document.body.style.overflow = overflow;
    };
  }, [open]);

  function close() {
    if (writing.current) return;
    dialog.current?.close();
    setOpen(false);
  }

  return (
    <CardShell card={card} action={
      <button type="button" data-weread-manage aria-label="配置微信读书" aria-haspopup="dialog" onClick={() => setOpen(true)} className="min-h-9 rounded-lg border border-[var(--border)] px-3 text-xs font-semibold">
        管理
      </button>
    }>
      <LibraryProgressSummary />
      {open && <dialog ref={dialog} aria-labelledby="weread-settings-title"
        onCancel={(event) => { event.preventDefault(); close(); }}
        className="fixed inset-0 m-auto max-h-[92dvh] w-[calc(100%_-_1rem)] max-w-lg overflow-y-auto rounded-2xl border border-[var(--border)] bg-[var(--background)] p-0 text-[var(--foreground)] shadow-xl backdrop:bg-black/30 sm:max-h-[85dvh]"
      >
      <div className="sticky top-0 z-10 flex items-center justify-between border-b border-[var(--border)] bg-[var(--background)] px-5 py-3">
        <h2 id="weread-settings-title" className="font-bold">微信读书配置</h2>
        <button type="button" autoFocus disabled={busy} onClick={close} className="min-h-11 px-3 text-sm disabled:opacity-40">关闭</button>
      </div>
      <div className="p-5">
      <fieldset disabled={busy} className="space-y-4">
      <section aria-label="微信读书连接" className="space-y-3">
        <h3 className="text-sm font-semibold">微信读书连接</h3>
        <WereadApiKey onBusyChange={onBusyChange} onChange={refresh} />
      </section>
      <section aria-label="阅读目标绑定" className="space-y-3">
        <h3 className="text-sm font-semibold">阅读目标绑定</h3>
        <LibrarySyncSettings onBusyChange={onBusyChange} />
      </section>
      </fieldset>
      </div>
      </dialog>}
    </CardShell>
  );
}
