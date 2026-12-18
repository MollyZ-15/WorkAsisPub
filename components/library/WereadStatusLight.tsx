"use client";

import { useState } from "react";
import clsx from "clsx";
import { RefreshCw } from "lucide-react";
import { useWereadStatus } from "@/lib/hooks/useWeread";

const LIGHTS: Record<string, { dot: string; label: string }> = {
  ok: { dot: "bg-[#2F9E63]", label: "微信读书已同步" },
  expired: { dot: "bg-[#E5484D]", label: "凭据认证或权限被拒绝" },
  error: { dot: "bg-[#E5484D]", label: "同步出错" },
  unconfigured: { dot: "bg-[#F0B429]", label: "未配置微信读书" },
  pending: { dot: "bg-[#F0B429]", label: "请先确认导入书籍" },
};

/** 微信读书同步状态灯:绿=正常,红=过期/出错(点开给重配引导),黄=未配置。 */
export default function WereadStatusLight() {
  const { status, error, isLoading, syncNow } = useWereadStatus();
  const [open, setOpen] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [notice, setNotice] = useState("");

  if (error) return <p role="alert" className="text-xs">微信读书状态加载失败，请刷新重试。</p>;
  if (isLoading || status === undefined) return null;
  const light = LIGHTS[status.state] ?? LIGHTS.error;

  return (
    <div className="relative flex flex-wrap items-center gap-2">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex items-center gap-1.5 rounded-full bg-[var(--muted)] px-2.5 py-1 text-[11px] font-semibold text-[var(--muted-foreground)]"
        title={light.label}
      >
        <span className={clsx("h-2 w-2 rounded-full", light.dot)} />
        微信读书
      </button>
      <button
        type="button"
        disabled={syncing || status.state === "unconfigured" || !!status.requiresConfirmation || !!status.running || (!!status.paused && !status.canRetry)}
        onClick={async () => {
          setSyncing(true); setNotice("");
          try { await syncNow(); setOpen(true); }
          catch (error) { setNotice(error instanceof Error ? error.message : "同步失败，请重试。"); }
          finally { setSyncing(false); }
        }}
        className="flex items-center gap-1 rounded-full bg-[var(--primary)] px-2.5 py-1 text-xs font-semibold text-white disabled:opacity-40"
      >
        <RefreshCw size={11} className={syncing ? "animate-spin" : ""} />
        {syncing ? "同步中…" : "立即同步"}
      </button>
      {status.requiresConfirmation && <p className="text-xs text-[var(--muted-foreground)]">请先点击「从微信读书导入」，加载书架并确认。</p>}
      {notice && <p role="alert" className="w-full text-xs text-[var(--muted-foreground)]">{notice}</p>}
      {open && (
        <div className="absolute right-0 top-8 z-10 w-72 rounded-xl border border-[var(--border)] bg-[var(--background)] p-3 text-xs shadow-lg">
          <p className="font-bold">{light.label}</p>
          {status.lastSyncAt !== null && (
            <p className="mt-1 text-[var(--muted-foreground)]">
              上次同步:{new Date(status.lastSyncAt).toLocaleString("zh-CN")}
            </p>
          )}
          {status.state === "ok" && (
            <p className="mt-1 text-[var(--muted-foreground)]">{status.message}</p>
          )}
          {(status.state === "expired" || status.state === "error") && (
            <p className="mt-1 leading-relaxed text-[var(--muted-foreground)]">
              {status.message}
            </p>
          )}
          {status.state === "unconfigured" && (
            <p className="mt-1 leading-relaxed text-[var(--muted-foreground)]">
              到「设置 → 外部数据源 → 微信读书」扫码登录(或粘贴
              cookie),即可自动同步划线与阅读进度。
            </p>
          )}
        </div>
      )}
    </div>
  );
}
