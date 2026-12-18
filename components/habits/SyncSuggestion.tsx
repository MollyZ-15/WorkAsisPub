"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { habitSyncSuggestion, type SyncChannelStatus } from "@/lib/settings/sync-hints";

type BbdcStatus = SyncChannelStatus & { quantities?: Array<{ id: string; name: string }> };

/**
 * 习惯保存后的同步绑定建议（spec 7.3）：显示名只作建议启发，
 * 绑定一律走 id。已有绑定可一键复用其数量；从未绑定则引导去设置页明确选择。
 * 「不了」由调用方记住忽略。
 */
export default function SyncSuggestion({
  habit,
  onBound,
  onDismiss,
}: {
  habit: { id: string; name: string };
  onBound: () => void;
  onDismiss: () => void;
}) {
  const [suggestion, setSuggestion] = useState<{
    habit: string;
    quantity: string | null;
  } | null>(null);
  const [quantityName, setQuantityName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const { id, name } = habit;

  useEffect(() => {
    let cancelled = false;
    void fetch("/api/bbdc")
      .then((res) => (res.ok ? res.json() : null))
      .then((status: BbdcStatus | null) => {
        if (cancelled || !status) return;
        const next = habitSyncSuggestion(status, { id, name });
        setSuggestion(next);
        setQuantityName(status.quantities?.find(q => q.id === next?.quantity)?.name ?? "");
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [id, name]);

  if (!suggestion) return null;

  async function bind() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/bbdc", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "bind",
          habit: suggestion!.habit,
          quantity: suggestion!.quantity,
        }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw new Error(body?.error ?? `绑定失败: ${res.status}`);
      }
      onBound();
    } catch (err) {
      setError(err instanceof Error ? err.message : "绑定失败");
    } finally {
      setBusy(false);
    }
  }

  if (suggestion.quantity === null)
    return (
      <div
        role="status"
        className="mb-4 rounded-xl border border-[var(--primary)] bg-[var(--muted)] p-3 text-xs"
      >
        <p>
          💡 检测到「不背单词」已连接：
          <Link href="/settings" className="underline">
            去设置页选择「{name}」与数量完成绑定
          </Link>
          后，每天新学单词可自动写入并打卡。
        </p>
        <div className="mt-2 flex gap-2">
          <button
            type="button"
            onClick={onDismiss}
            className="rounded-lg border border-[var(--border)] px-3 py-1.5"
          >
            不了，手动记
          </button>
        </div>
      </div>
    );

  return (
    <div
      role="status"
      className="mb-4 rounded-xl border border-[var(--primary)] bg-[var(--muted)] p-3 text-xs"
    >
      <p>
        💡 检测到「不背单词」已连接：要把每天新学单词自动写入「
        {quantityName || "已绑定"}」数量、并给「{name}」打卡吗？
      </p>
      <div className="mt-2 flex gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={() => void bind()}
          className="rounded-lg bg-[var(--primary)] px-3 py-1.5 font-semibold text-white disabled:opacity-50"
        >
          {busy ? "绑定中…" : "绑定"}
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={onDismiss}
          className="rounded-lg border border-[var(--border)] px-3 py-1.5"
        >
          不了，手动记
        </button>
      </div>
      {error && (
        <p role="alert" className="mt-2 text-red-600">
          {error}
        </p>
      )}
    </div>
  );
}
