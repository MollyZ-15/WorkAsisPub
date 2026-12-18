import dayjs from "dayjs";
import "dayjs/locale/zh-cn";
import { VaultStore } from "@/lib/vault/store";
import { recordStreak } from "@/lib/vault/daily";
import { readHabitDefs } from "@/lib/habits/definitions";
import { weekRhythm } from "@/lib/stats/week";
import { reviewWeekId } from "@/lib/review/period";
import { appDbPath, vaultPath } from "@/lib/env";
import { shanghaiToday } from "@/lib/caldav/time";
import { readCountdown } from "@/lib/settings/countdown";
import { resolveDisplayName } from "@/lib/settings/profile";
import { aiEncouragementActive } from "@/lib/agent/encouragement";
import type { Domain } from "@/lib/mode";
import EncouragementCard from "@/components/dashboard/EncouragementCard";
import GoalsCard from "@/components/dashboard/GoalsCard";
import HabitsCard from "@/components/dashboard/HabitsCard";
import NoteCard from "@/components/dashboard/NoteCard";
import ReviewCard from "@/components/dashboard/ReviewCard";
import TodayPlansCard from "@/components/dashboard/TodayPlansCard";
import RecentDDLCard from "@/components/dashboard/RecentDDLCard";
import AchievementsCard from "@/components/dashboard/AchievementsCard";
import LibraryCard from "@/components/dashboard/LibraryCard";
import CountdownNote from "@/components/dashboard/CountdownNote";
import ModeSwitch from "@/components/shell/ModeSwitch";

function greeting(hour: number): string {
  if (hour < 5) return "夜深了";
  if (hour < 12) return "早上好";
  if (hour < 14) return "中午好";
  if (hour < 18) return "下午好";
  return "晚上好";
}

/**
 * 两域共用的仪表盘(work-life-parity D3)。
 * work 域裁掉生活专属卡片:鼓励/习惯/日记/图书馆(复盘卡 P2 接入);
 * 连续记录(streak)读的是日记文件,同为 life 概念。
 */
export default async function Dashboard({ domain }: { domain: Domain }) {
  const isWork = domain === "work";
  const now = dayjs();
  const today = now.format("YYYY-MM-DD");
  const store = new VaultStore(vaultPath());
  const dbPath = process.env.DATABASE_PATH ?? "./data/index.db";
  const [streak, defs] = isWork
    ? [0, []]
    : await Promise.all([recordStreak(store, today), readHabitDefs(store)]);
  const week = isWork ? null : weekRhythm(dbPath, today);
  const previousWeek = isWork ? [] : weekRhythm(dbPath, today, now.subtract(1, "week").format("YYYY-MM-DD"));
  const name = resolveDisplayName(appDbPath());
  const countdown = isWork ? null : readCountdown(appDbPath());

  return (
    <div className="w-full">
      <div className="mb-5 flex items-start justify-between gap-3 md:items-center">
        <div className="min-w-0">
          <h1 className="text-[22px] leading-snug font-extrabold [overflow-wrap:anywhere]">
            {greeting(now.hour())}
            {name !== null ? `，${name}` : ""}
            {!isWork && (
              <span className="block text-xs font-normal text-[var(--muted-foreground)]">
                {streak > 0 ? `连续记录 ${streak} 天` : "从今天开始记录"}
              </span>
            )}
          </h1>
          <ModeSwitch variant="shortcut" />
        </div>
        <div className="flex flex-none flex-col items-end">
          <span className="rounded-full border border-[var(--border)] bg-[var(--card)] px-3.5 py-1.5 text-xs text-[var(--muted-foreground)]">
            {now.locale("zh-cn").format("YYYY年M月D日 · dddd")}
          </span>
          {countdown && <CountdownNote initial={countdown} today={shanghaiToday(now.toDate())} />}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 [&>*]:min-w-0">
        {!isWork && (
          <EncouragementCard
            store={store}
            db={dbPath}
            today={today}
            aiOn={aiEncouragementActive(appDbPath())}
          />
        )}

        {isWork ? (
          <>
            {/* 工作台:执行带三张卡一行(今日计划 / 近期 DDL / 本周复盘),成就墙单起一行 */}
            <div className="grid gap-4 md:col-span-2 lg:grid-cols-3 [&>*]:min-w-0">
              <TodayPlansCard date={today} />
              <RecentDDLCard date={today} />
              <ReviewCard store={store} appDb={appDbPath()} weekId={reviewWeekId(today)} domain={domain} />
            </div>

            <AchievementsCard />
          </>
        ) : (
          <>
            <AchievementsCard />

            {week !== null && (
              <HabitsCard
                key={today}
                date={today}
                week={week}
                previousWeek={previousWeek}
                total={defs.filter((d) => !d.archived && !d.deleted).length}
              />
            )}

            <TodayPlansCard date={today} />

            <div className="grid gap-4 md:col-span-2 lg:grid-cols-3 [&>*]:min-w-0">
              <NoteCard today={today} />
              <ReviewCard store={store} appDb={appDbPath()} weekId={reviewWeekId(today)} domain={domain} />
              <RecentDDLCard date={today} />
            </div>
          </>
        )}

        <GoalsCard store={store} db={dbPath} today={today} year={now.year()} domain={domain} />

        {!isWork && <LibraryCard />}
      </div>
    </div>
  );
}
