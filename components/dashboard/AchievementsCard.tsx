"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import useSWR from "swr";
import { modeFromPathname, modePath } from "@/lib/mode";
import Card from "@/components/ui/Card";
import AchievementCard from "@/components/achievements/AchievementCard";
import AchievementDetailDialog from "@/components/achievements/AchievementDetailDialog";
import type { WallItem } from "@/lib/achievements/view";
import { TravelCard, useTravel } from "@/components/travel/TravelPanel";

export default function AchievementsCard() {
  const mode = modeFromPathname(usePathname());
  const [opened, setOpened] = useState<WallItem | null>(null);
  const isWork = mode === "work";
  // 旅行是生活专属;work 域不取数也不渲染(work-life-parity §5)
  const { data: travel } = useTravel(!isWork);
  const { data, error, isLoading } = useSWR<{ items: WallItem[] }>(
    `/api/achievements?latest=12&domain=${mode}&scope=home`,
    async (url: string) => {
      const response = await fetch(url);
      if (!response.ok) throw new Error("成就加载失败");
      return response.json();
    },
  );
  // 待确认数:写入即时触发后候选随时可能出现,首页给常显入口。
  // 失败/加载中不显示(静默,不干扰首页)。
  const { data: pending } = useSWR<{ items: unknown[] }>(
    `/api/achievements/pending?domain=${mode}`,
    async (url: string) => {
      const response = await fetch(url);
      if (!response.ok) throw new Error(`请求失败: ${response.status}`);
      return response.json();
    },
  );
  const pendingCount = pending?.items.length ?? 0;
  return (
    <Card
      title="成就"
      right={
        <span className="flex items-center gap-3">
          {pendingCount > 0 && (
            <Link
              href={modePath(mode, "/achievements")}
              className="rounded-full bg-[var(--primary)]/10 px-2 py-0.5 text-xs font-semibold text-[var(--primary-strong)]"
            >
              {pendingCount} 条待确认
            </Link>
          )}
          <Link href={modePath(mode, "/achievements")}>查看全部 →</Link>
        </span>
      }
      className="min-w-0 md:col-span-2"
    >
      {error ? (
        <p className="text-sm">成就加载失败，请刷新重试。</p>
      ) : isLoading ? (
        <p className="text-sm">加载中…</p>
      ) : !data?.items.length && !travel?.visits.length ? (
        <p className="text-sm text-[var(--muted-foreground)]">
          还没有已确认成就，去成就墙记录第一条。
        </p>
      ) : (
        <div
          role="region"
          aria-label="最近成就，可横向滚动"
          tabIndex={0}
          className="achievement-scroll flex min-w-0 max-w-full items-start gap-3 overflow-x-auto px-1 pt-1 pb-3 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--primary)]"
        >
          {!!travel?.visits.length && <div className="w-[201px] max-w-[calc(100%-24px)] shrink-0"><TravelCard visits={travel.visits} /></div>}
          {data?.items.map(
            (item) =>
              (
                <div
                  key={item.kind === "achievement" ? item.rel : `${item.cardKind}:${item.habit}`}
                  className="w-[201px] max-w-[calc(100%-24px)] shrink-0"
                >
                  <AchievementCard
                    item={item}
                    tint="#F3E8FF"
                    onOpen={() => setOpened(item)}
                  />
                </div>
              ),
          )}
        </div>
      )}
      {opened && (
        <AchievementDetailDialog
          item={opened}
          tint="#F3E8FF"
          onClose={() => setOpened(null)}
        />
      )}
    </Card>
  );
}
