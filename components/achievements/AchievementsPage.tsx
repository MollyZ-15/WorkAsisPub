"use client";

import { useState } from "react";
import { usePathname } from "next/navigation";
import dayjs from "dayjs";
import clsx from "clsx";
import { Plus } from "lucide-react";
import { useAchievements, type WallItem } from "@/lib/hooks/useAchievements";
import { type WallFilter, type WallTypeFilter } from "@/lib/achievements/view";
import { modeFromPathname, wallDomain } from "@/lib/mode";
import { isValidDate } from "@/lib/date";
import { TINTS } from "@/components/ui/tints";
import AchievementCard from "@/components/achievements/AchievementCard";
import AchievementFormDialog from "@/components/achievements/AchievementFormDialog";
import AchievementDetailDialog from "@/components/achievements/AchievementDetailDialog";
import PendingQueue from "@/components/achievements/PendingQueue";
import ScanBackfill from "./ScanBackfill";
import TravelPanel from "@/components/travel/TravelPanel";
import CollectionHeader, { CollectionSearch, collectionAction } from "@/components/ui/CollectionHeader";

type RangeKey = "year" | "quarter" | "month" | "custom";

const RANGE_LABELS: Record<RangeKey, string> = {
  year: "今年",
  quarter: "本季",
  month: "本月",
  custom: "自定义",
};

const TYPE_LABELS: Record<WallTypeFilter, string> = {
  manual: "手动",
  goal: "目标",
  ai: "AI",
  streak: "连续",
  count: "累计",
};

/** 预设时间范围 → [from, today];custom 由输入框决定。 */
function presetRange(key: Exclude<RangeKey, "custom">, today: string): string {
  const d = dayjs(today);
  if (key === "month") return d.startOf("month").format("YYYY-MM-DD");
  if (key === "quarter") {
    return d
      .month(Math.floor(d.month() / 3) * 3)
      .startOf("month")
      .format("YYYY-MM-DD");
  }
  return d.startOf("year").format("YYYY-MM-DD");
}

export default function AchievementsPage() {
  const today = dayjs().format("YYYY-MM-DD");
  // 归属看地址:成就墙在哪个模式下打开,默认就只看那一域。
  const mode = modeFromPathname(usePathname());
  const [range, setRange] = useState<RangeKey>("year");
  const [customFrom, setCustomFrom] = useState("");
  const [customTo, setCustomTo] = useState("");
  const [type, setType] = useState<WallTypeFilter | undefined>(undefined);
  // 默认按模式分流;打开它才跨域看全貌。这是一次性视图状态,不改任何数据的归属。
  const [showAllDomains, setShowAllDomains] = useState(false);
  const [query, setQuery] = useState("");
  const [formOpen, setFormOpen] = useState(false);
  const [opened, setOpened] = useState<{ item: WallItem; tint: string } | null>(
    null,
  );

  const filter: WallFilter = {
    from: range === "custom" ? customFrom : presetRange(range, today),
    to: range === "custom" ? customTo : today,
    ...(type !== undefined ? { type } : {}),
    domain: wallDomain(showAllDomains, mode),
  };
  const reversedRange = range === "custom" && isValidDate(customFrom) && isValidDate(customTo) && customFrom > customTo;
  const filterReady =
    range !== "custom" || (isValidDate(customFrom) && isValidDate(customTo) && !reversedRange);
  const { items, hiddenByDomain, isLoading, error, add, refresh } = useAchievements(
    filterReady ? filter : null,
    mode,
  );
  const keyword = query.trim().toLocaleLowerCase();
  const shown = filterReady ? items.filter(item => !keyword || (
    item.kind === "achievement" ? [item.title, item.note, item.goal, item.habit] : [item.habitName, item.habit]
  ).some(value => value?.toLocaleLowerCase().includes(keyword))) : [];

  return (
    <div className="w-full">
      <CollectionHeader title="成就墙">
        <button
          type="button"
          onClick={() => setFormOpen(true)}
          className={collectionAction}
        >
          <Plus size={14} strokeWidth={2.5} /> 添加成就
        </button>
      </CollectionHeader>

      {mode === "life" && <TravelPanel />}
      <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-2">
        <CollectionSearch label="搜索成就" value={query} onChange={setQuery} />
        <div className="flex gap-1 rounded-full bg-[var(--muted)] p-1">
          {(Object.keys(RANGE_LABELS) as RangeKey[]).map((r) => (
            <button
              key={r}
              type="button"
              onClick={() => setRange(r)}
              className={clsx(
                "rounded-full px-3.5 py-1 text-xs font-semibold transition-colors",
                range === r
                  ? "bg-[var(--card)] text-[var(--primary-strong)] shadow-sm"
                  : "text-[var(--muted-foreground)]",
              )}
            >
              {RANGE_LABELS[r]}
            </button>
          ))}
        </div>
        {range === "custom" && (
          <div className="flex min-w-0 items-center gap-1.5 text-xs text-[var(--muted-foreground)]">
            <input
              type="date"
              aria-label="开始日期"
              aria-invalid={reversedRange}
              value={customFrom}
              onChange={(e) => setCustomFrom(e.target.value)}
              className="min-w-0 rounded-[8px] border border-[var(--border)] bg-[var(--muted)] px-2 py-1 outline-none focus:border-[var(--primary)]"
            />
            ~
            <input
              type="date"
              aria-label="结束日期"
              aria-invalid={reversedRange}
              value={customTo}
              onChange={(e) => setCustomTo(e.target.value)}
              className="min-w-0 rounded-[8px] border border-[var(--border)] bg-[var(--muted)] px-2 py-1 outline-none focus:border-[var(--primary)]"
            />
          </div>
        )}
        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            onClick={() => setType(undefined)}
            className={clsx(
              "rounded-full px-3 py-1 text-xs font-semibold",
              type === undefined
                ? "bg-[var(--primary)] text-white"
                : "bg-[var(--muted)] text-[var(--muted-foreground)]",
            )}
          >
            全部
          </button>
          {(Object.keys(TYPE_LABELS) as WallTypeFilter[]).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setType(t)}
              className={clsx(
                "rounded-full px-3 py-1 text-xs font-semibold",
                type === t
                  ? "bg-[var(--primary)] text-white"
                  : "bg-[var(--muted)] text-[var(--muted-foreground)]",
              )}
            >
              {TYPE_LABELS[t]}
            </button>
          ))}
        </div>
        <button
          type="button"
          aria-pressed={showAllDomains}
          onClick={() => setShowAllDomains((on) => !on)}
          className={clsx(
            "rounded-full border px-3 py-1 text-xs font-semibold",
            showAllDomains
              ? "border-[var(--primary)] text-[var(--primary-strong)]"
              : "border-[var(--border)] text-[var(--muted-foreground)]",
          )}
        >
          显示两种模式
        </button>
      </div>

      {/* 默认分流时说清楚挡掉了什么,否则会以为数据丢了。 */}
      {filterReady && !showAllDomains && hiddenByDomain > 0 && (
        <p className="mb-4 text-xs text-[var(--muted-foreground)]">
          另一个模式还有 {hiddenByDomain} 条成就。
        </p>
      )}

      <ScanBackfill domain={mode} />
      <PendingQueue domain={mode} />

      {reversedRange ? (
        <p role="alert" className="text-sm text-red-600">开始日期不能晚于结束日期。</p>
      ) : !filterReady ? (
        <p role="status" className="text-sm text-[var(--muted-foreground)]">请选择开始和结束日期。</p>
      ) : error ? (
        <p role="alert" className="text-sm text-red-600">成就加载失败。<button type="button" className="ml-2 underline" onClick={() => void refresh()}>重试</button></p>
      ) : isLoading ? (
        <p className="text-sm text-[var(--muted-foreground)]">加载中…</p>
      ) : shown.length === 0 ? (
        <p className="text-sm text-[var(--muted-foreground)]">
          {keyword ? "没有匹配的成就。" : hiddenByDomain > 0
            ? "这个范围只有另一个模式的成就,已按当前模式隐藏。"
            : "这个范围还没有成就,点右上角「添加成就」记录一条。"}
        </p>
      ) : (
        <div className="flex flex-wrap items-start gap-3">
          {shown.map((item, i) => {
            const key =
              item.kind === "achievement"
                ? item.rel
                : `derived:${item.cardKind}:${item.habit}`;
            return (
              <AchievementCard
                key={key}
                item={item}
                tint={TINTS[i % TINTS.length]}
                showDomain={showAllDomains}
                onOpen={() =>
                  setOpened({ item, tint: TINTS[i % TINTS.length] })
                }
              />
            );
          })}
        </div>
      )}
      {formOpen && (
        <AchievementFormDialog
          domain={mode}
          onClose={() => setFormOpen(false)}
          onSave={add}
        />
      )}
      {opened !== null && (
        <AchievementDetailDialog
          item={
            items.find(
              (item) =>
                item.kind === "derived" &&
                opened.item.kind === "derived" &&
                item.cardKind === opened.item.cardKind &&
                item.habit === opened.item.habit,
            ) ?? opened.item
          }
          tint={opened.tint}
          onClose={() => setOpened(null)}
        />
      )}
    </div>
  );
}
