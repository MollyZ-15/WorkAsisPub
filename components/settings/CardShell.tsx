"use client";

import clsx from "clsx";
import type { IntegrationCard } from "@/lib/hooks/useIntegrations";

export const STATE_LIGHTS: Record<string, { dot: string; label: string }> = {
  ok: { dot: "bg-[#2F9E63]", label: "正常" },
  expired: { dot: "bg-[#E5484D]", label: "凭据过期" },
  error: { dot: "bg-[#E5484D]", label: "出错" },
  pending: { dot: "bg-[#F0B429]", label: "待确认" },
  paused: { dot: "bg-[#F0B429]", label: "已暂停" },
  idle: { dot: "bg-[var(--muted-foreground)]", label: "待同步" },
  unconfigured: { dot: "bg-[#F0B429]", label: "未配置" },
  "not-wired": { dot: "bg-[var(--muted-foreground)]", label: "未接入" },
};

/** 数据源卡片外壳:名称 + 状态灯 + 描述 + 各源专属操作区。 */
export default function CardShell({
  card,
  children,
  action,
}: {
  card: IntegrationCard;
  children?: React.ReactNode;
  action?: React.ReactNode;
}) {
  const light = STATE_LIGHTS[card.state] ?? STATE_LIGHTS.error;
  return (
    <section className="rounded-xl border border-[var(--border)] bg-[var(--background)] p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-[15px] font-bold">{card.name}</h2>
        <div className="flex flex-wrap items-center gap-2">
        <span
          className={clsx(
            "flex items-center gap-1.5 rounded-full bg-[var(--muted)] px-2.5 py-1",
            "text-[11px] font-semibold text-[var(--muted-foreground)]"
          )}
        >
          <span className={clsx("h-2 w-2 rounded-full", light.dot)} />
          {light.label}
        </span>
        {action}
        </div>
      </div>
      <p className="mt-1.5 text-xs leading-relaxed text-[var(--muted-foreground)]">
        {card.message}
      </p>
      {card.lastSyncAt !== null && (
        <p className="mt-1 text-xs text-[var(--muted-foreground)]">
          上次同步:{new Date(card.lastSyncAt).toLocaleString("zh-CN")}
        </p>
      )}
      {children}
    </section>
  );
}
