"use client";

import { useState } from "react";
import { useSWRConfig } from "swr";
import { readStreamEvents } from "@/lib/agent/stream-events";
import type { Domain } from "@/lib/mode";
import { secondaryButton } from "./buttonStyles";

interface ScanResult {
  scanned: number;
  added: number;
  failed: number;
}

/**
 * 「扫描补建」:补扫最近 30 天小记,把漏掉的成就提取进待确认队列。
 * 独立于 PendingQueue 渲染——队列空时(最需要补扫时)它也得在。
 */
export default function ScanBackfill({ domain }: { domain: Domain }) {
  const { mutate } = useSWRConfig();
  const [scanning, setScanning] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const scan = async () => {
    setScanning(true);
    setMessage(null);
    try {
      const res = await fetch("/api/achievements/pending/scan", {
        method: "POST",
        headers: { "content-type": "application/json", accept: "text/event-stream" },
        body: JSON.stringify({}),
      });
      if (!res.ok) throw new Error(`扫描失败: ${res.status}`);
      let counts: ScanResult;
      if (res.headers.get("content-type")?.includes("text/event-stream")) {
        const terminal = await readStreamEvents<ScanResult, { date: string; completed: number; total: number; status: string; added?: number }>(res, event => {
          if (event.type !== "progress") return;
          const step = event.progress;
          setMessage(`${step.date} · ${step.completed}/${step.total} 天 · ${step.status === "failed" ? "失败，可重试" : step.status === "skipped" ? "已跳过" : step.status === "processed" ? `新增 ${step.added ?? 0} 条` : "正在扫描"}`);
          if (step.added) void mutate(`/api/achievements/pending?domain=${domain}`);
        });
        if (terminal.status !== "success" || !terminal.result) throw new Error(terminal.error ?? "扫描中断，请重试");
        counts = terminal.result;
      } else counts = (await res.json()) as ScanResult;
      const { scanned, added, failed } = counts;
      setMessage(
        `扫描 ${scanned} 天,新增 ${added} 条候选${failed > 0 ? `,${failed} 天失败(可重试)` : ""}`,
      );
      await mutate(`/api/achievements/pending?domain=${domain}`);
    } catch (err) {
      setMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setScanning(false);
    }
  };

  return (
    <div className="mb-3 flex items-center gap-3">
      <button
        type="button"
        disabled={scanning}
        onClick={() => void scan()}
        className={secondaryButton}
      >
        {scanning ? "扫描中…" : "扫描补建"}
      </button>
      {message !== null && (
        <p className="text-xs text-[var(--muted-foreground)]">{message}</p>
      )}
    </div>
  );
}
