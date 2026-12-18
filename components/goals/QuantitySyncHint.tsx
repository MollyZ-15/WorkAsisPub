"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { quantityDisplayName } from "@/lib/quantities/display";
import {
  quantitySyncHint,
  type QuantitySyncHint,
  type SyncChannelStatus,
} from "@/lib/settings/sync-hints";

/** 目标表单数量的同步徽标/引导（只读；配置与绑定永远在设置页）。 */
export default function QuantitySyncHint({
  quantity,
}: {
  quantity: { id: string; name: string };
}) {
  const [hint, setHint] = useState<QuantitySyncHint>(null);
  const { id, name } = quantity;

  useEffect(() => {
    let cancelled = false;
    void fetch("/api/bbdc")
      .then((res) => (res.ok ? res.json() : null))
      .then((status: SyncChannelStatus | null) => {
        if (!cancelled && status)
          setHint(quantitySyncHint(status, { id, name }));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [id, name]);

  if (hint === "synced")
    return (
      <span className="ml-2 rounded-full border border-[var(--primary)] px-2 py-0.5 text-[10px] text-[var(--primary)]">
        不背单词 · 自动同步
      </span>
    );
  if (hint === "unbound")
    return (
      <p className="mt-1 text-[11px] text-[var(--muted-foreground)]">
        不背单词已连接但未绑定此数量，
        <Link href="/settings" className="underline">
          去设置页绑定
        </Link>
        后可自动同步。
      </p>
    );
  if (hint === "connect")
    return (
      <p className="mt-1 text-[11px] text-[var(--muted-foreground)]">
        不背单词未连接，
        <Link href="/settings" className="underline">
          去设置页连接
        </Link>
        后「{quantityDisplayName(quantity)}」可自动同步；当前先按手动录入保存。
      </p>
    );
  return null;
}
