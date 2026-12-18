"use client";

import clsx from "clsx";
import IconChip from "@/components/ui/IconChip";
import type { WallItem } from "@/lib/hooks/useAchievements";
import type { Domain } from "@/lib/mode";
import { itemImage } from "@/lib/achievements/image";
import AchievementImage from "./AchievementImage";

/** 类型徽标文案与配色(派生卡用 cardKind,落盘成就用 type)。 */
export const TYPE_BADGES: Record<string, { label: string; className: string }> =
  {
    manual: {
      label: "手动",
      className: "bg-[var(--muted)] text-[var(--muted-foreground)]",
    },
    goal: { label: "目标", className: "bg-[#DCF5E5] text-[#2F9E63]" },
    ai: { label: "AI", className: "bg-[#F3E8FF] text-[#8B5CF6]" },
    streak: { label: "连续", className: "bg-[#FFE8D6] text-[#EA7A3C]" },
    count: { label: "累计", className: "bg-[#E0ECFF] text-[#4A7FD4]" },
  };

export function TypeBadge({ type }: { type: string }) {
  const badge = TYPE_BADGES[type] ?? TYPE_BADGES.manual;
  return (
    <span
      className={clsx(
        "rounded-full px-2 py-0.5 text-[10px] font-semibold",
        badge.className,
      )}
    >
      {badge.label}
    </span>
  );
}

/** 落盘成就类型的来源行文案。 */
const TYPE_TEXT: Record<string, string> = {
  manual: "手动记录",
  goal: "目标达成",
  ai: "AI 提取",
};

/** 跨域查看时用的归属文案。 */
const DOMAIN_TEXT: Record<Domain, string> = { life: "生活", work: "工作" };

/**
 * 成就墙卡片:落盘成就与派生统计卡(活卡)统一渲染。
 *
 * `showDomain` 只在跨域查看(「全部显示」)时打开:默认视图里全是当前模式的
 * 条目,再给每条挂个模式标签是噪音;混在一起时才需要分得清谁来自哪。
 */
export default function AchievementCard({
  item,
  tint,
  onOpen,
  showDomain = false,
}: {
  item: WallItem;
  tint: string;
  onOpen: () => void;
  showDomain?: boolean;
}) {
  const derived = item.kind === "derived";
  const title = derived
    ? item.cardKind === "streak"
      ? "连续打卡"
      : "本年累计"
    : item.title;
  // 关联:这条成就属于哪个习惯/目标,可空。
  const association = derived
    ? `习惯 · ${item.habitName ?? item.habit} · ${item.cardKind === "count" ? `${item.date.slice(0, 4)} 年` : `截至 ${item.date}`}`
    : [
        item.habit?.trim() ? `习惯 · ${item.habit.trim()}` : "",
        item.goal?.trim() ? `目标 · ${item.goal.trim()}` : "",
      ]
        .filter(Boolean)
        .join(" · ");
  const typeText = derived ? "" : (TYPE_TEXT[item.type] ?? TYPE_TEXT.manual);
  const domainText = showDomain ? DOMAIN_TEXT[item.domain] : "";
  // 信息行:跨域查看时先写归属,再写关联,再写来源(备注已在文字图里)。
  const info = [domainText, association, typeText].filter(Boolean).join(" · ");
  const derivedInfo = [domainText, association].filter(Boolean).join(" · ");
  return (
    <button
      type="button"
      onClick={onOpen}
      className="flex min-w-0 w-full max-w-[258px] flex-col gap-2 rounded-[18px] border border-[var(--border)] bg-[var(--card)] p-2 text-left shadow-[0_4px_20px_rgba(140,124,240,0.06)] transition-transform hover:-translate-y-0.5"
    >
      <div className="w-full">
        <AchievementImage image={itemImage(item)} date={item.date} />
      </div>
      {/* 固定行高保持卡片底部对齐。 */}
      <div className="grid w-full min-w-0 grid-rows-[auto_15px] gap-[3px] leading-[1.35]">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="shrink-0">
            <IconChip
              name={derived ? item.icon : "star"}
              tint={tint}
              size={24}
            />
          </span>
          <p
            title={title}
            className="min-w-0 flex-1 truncate text-[13px] font-bold"
          >
            {title}
          </p>
          {derived ? (
            <TypeBadge type={item.cardKind} />
          ) : (
            <time
              dateTime={item.date}
              className="shrink-0 whitespace-nowrap text-[10px] text-[var(--muted-foreground)]"
            >
              {item.date.slice(5)}
            </time>
          )}
        </div>

        {derived ? (
          // 数值已在文字图里呈现,下方只留关联行。
          <p
            title={derivedInfo}
            className="truncate px-[3px] text-[10px] text-[var(--muted-foreground)]"
          >
            {derivedInfo}
          </p>
        ) : (
          <p
            title={info}
            className="truncate px-[3px] text-[11px] text-[var(--muted-foreground)]"
          >
            {info}
          </p>
        )}
      </div>
    </button>
  );
}
