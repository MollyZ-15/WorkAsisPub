import Link from "next/link";
import { Star } from "lucide-react";
import IconChip from "@/components/ui/IconChip";
import Card from "@/components/ui/Card";
import GoalsTable from "./GoalsTable";
import GoalEditButton from "./GoalEditButton";
import { listGoalsWithProgress } from "@/lib/goals/progress";
import { goalPeriod } from "@/lib/goals/goals";
import { goalPace, type Pace } from "@/lib/goals/pace";
import { formatCount } from "@/lib/format";
import { parseMetricSource, progressUnit } from "@/lib/goals/metric-source";
import { CATEGORY_COLORS } from "@/components/ui/tints";
import type { VaultStore } from "@/lib/vault/store";
import { modeHome, modePath, type Domain } from "@/lib/mode";

/** 今日时间线刻度:标记在进度条的时间进度位置,以条心垂直居中。 */
function Tick({ pct }: { pct: number }) {
  return (
    <span
      className="absolute top-1/2 h-[10px] w-[2px] -translate-y-1/2 rounded-full bg-[#C9C2E8]"
      style={{ left: `${pct}%` }}
    />
  );
}

/** 节奏徽章:🚀 领先(绿)/ 🐢 落后(红),圆滚胶囊。 */
function PaceBadge({ badge }: { badge: NonNullable<Pace["badge"]> }) {
  const ahead = badge.direction === "ahead";
  return (
    <span
      className="inline-flex flex-none items-center gap-0.5 rounded-full px-2 py-0.5 text-[10px] font-semibold"
      style={
        ahead
          ? { color: "#2FA36B", background: "#E5F6EE" }
          : { color: "#E0654F", background: "#FDECEA" }
      }
    >
      {ahead ? "🚀 领先" : "🐢 落后"} {badge.pp}pp
    </span>
  );
}

/** 仪表盘年度目标区块:整体完成度 + 目标表格,点行进任务书对应目标。 */
export default async function GoalsCard({
  store,
  db,
  today,
  year,
  domain = "life",
}: {
  store: VaultStore;
  db: string;
  today: string;
  year: number;
  domain?: Domain;
}) {
  const all = await listGoalsWithProgress(store, db, today, domain);
  const goalsHref = modePath(domain, `/goals?returnTo=${encodeURIComponent(modeHome(domain))}`);

  const active = all.filter(({ goal }) => goal.status === "active");
  const doneCount = all.filter(({ goal }) => goal.status === "done").length;

  // 整体完成度:非 direction 目标进度(封顶 100%)的均值
  // (direction 型 value 恒为 0,计入只会拉低均值;落后计数同理排除)
  const scored = active.filter(({ goal }) => goal.mode !== "direction");
  const overall =
    scored.length > 0
      ? scored.reduce((s, { progress }) => s + Math.min(progress.value, 1), 0) /
        scored.length
      : 0;

  const overallPace = goalPace(overall, goalPeriod({ year }), today);
  const yearTimePct = Math.round(overallPace.time * 100);
  // +ε:0.575 这类精确半值在浮点里略小于 .5,展示按四舍五入直觉进位
  const overallPct = Math.round(overall * 100 + 1e-6);
  // 每个目标的节奏只算一次:落后计数与行渲染共用
  const paces = new Map(
    scored.map(({ goal, progress }) => [
      goal.rel,
      goalPace(progress.value, goalPeriod(goal), today),
    ])
  );
  const behindCount = scored.filter(
    ({ goal }) => paces.get(goal.rel)?.badge?.direction === "behind"
  ).length;

  // 分类标签按顺序轮换取色，未分类用灰。
  const categories = [
    ...new Set(active.map(({ goal }) => goal.category ?? "未分类")),
  ].sort((a, b) =>
    a === "未分类" ? 1 : b === "未分类" ? -1 : a.localeCompare(b)
  );
  const categoryTints = ["blue", "violet", "amber", "green", "rose"];
  const catTint = new Map(
    categories.map((cat, i) => [cat, categoryTints[i % categoryTints.length]] as const)
  );
  const rows = categories.flatMap((category) =>
    active
      .filter(({ goal }) => (goal.category ?? "未分类") === category)
      .map((item) => ({ ...item, category, tint: catTint.get(category)! }))
  );

  return (
    <Card
      title={`${year} 年度目标`}
      right={<Link href={goalsHref} className="text-[var(--primary)]">查看全部 →</Link>}
      className="md:col-span-2"
    >
      {active.length === 0 ? (
        <p className="py-2 text-center text-xs text-[var(--muted-foreground)]">
          还没有年度目标,去<Link href={goalsHref} className="text-[var(--primary)]">目标页</Link>新建一个
        </p>
      ) : (
        <>
        <div className="mb-3 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-xl border border-[var(--border)] bg-[var(--muted)] px-3 py-2 text-[10.5px] text-[var(--muted-foreground)]">
          <span className="flex-none">
            整体{" "}
            <b className="text-[13px] font-bold text-[var(--foreground)]">
              {overallPct}%
            </b>
          </span>
          <span className="flex-none">· 时间 {yearTimePct}%</span>
          {overallPace.badge ? <PaceBadge badge={overallPace.badge} /> : null}
          <span className="basis-full sm:ml-auto sm:basis-auto">
            进行中 {active.length} · 已完成 {doneCount} · 落后 {behindCount}
          </span>
        </div>
        <GoalsTable rows={rows.map(({ goal, progress, category }) => ({
          title: goal.title,
          category,
          priority: goal.priority ?? 0,
          progress: progress.value,
        }))}>
            {rows.map(({ goal, progress, category, tint }) => {
              const direction = goal.mode === "direction";
              // +ε:与头部同一舍入口径(精确 .5 进位)
              const pct = Math.round(progress.value * 100 + 1e-6);
              const pace =
                paces.get(goal.rel) ??
                goalPace(progress.value, goalPeriod(goal), today);
              // spec:超额徽章必为领先——周期末尾 capped diff≈0 时兜底,
              // pp 至少反映超额幅度(pct-100)
              const badge =
                pace.badge ??
                (pct > 100
                  ? {
                      direction: "ahead" as const,
                      pp: Math.max(
                        Math.round((1 - pace.time) * 100),
                        pct - 100
                      ),
                    }
                  : null);
              const unit = goal.metric
                ? progressUnit(parseMetricSource(goal.metric.source))
                : "";
              const unitSuffix = unit === "" ? "" : ` ${unit}`;
              const categoryColor =
                category === "未分类"
                  ? { bg: "#E9E8E6", fg: "#62615E" }
                  : CATEGORY_COLORS[tint] ?? CATEGORY_COLORS.violet;
              return (
                <div key={goal.rel} className="flex items-center gap-1">
                <Link
                  href={`${modePath(domain, "/taskbook")}?goal=${encodeURIComponent(goal.rel)}`}
                  className="flex min-w-0 flex-1 items-center gap-2 py-1.5 @xl:gap-3 @xl:py-[7px]"
                >
                  <IconChip name={goal.icon ?? "target"} tint={goal.iconTint} size={22} />
                  <span className="min-w-0 flex-1 truncate text-[12.5px] font-semibold @xl:w-36 @xl:flex-none @4xl:w-40">
                    {goal.title}
                  </span>
                  <span className="hidden w-[72px] flex-none items-center @xl:flex">
                    <span className="truncate rounded-[4px] px-1.5 py-0.5 text-[10.5px] font-normal" title={category} style={{ color: categoryColor.fg, background: categoryColor.bg }}>{category}</span>
                  </span>
                  {direction ? (
                    <span className="min-w-[64px] max-w-[380px] flex-[1.5] text-[10.5px] text-[var(--muted-foreground)]">
                      方向型 · 累计中
                    </span>
                  ) : (
                    <span className="flex min-w-[64px] max-w-[380px] flex-[1.5] items-center gap-1.5 @xl:gap-2">
                      <span className="relative h-[5px] min-w-0 flex-1">
                        <span className="progress-track block h-full overflow-hidden rounded-full">
                          <span
                            className="block h-full rounded-full bg-[var(--primary)]"
                            style={{ width: `${Math.min(pct, 100)}%` }}
                          />
                        </span>
                        {goal.metric ? (
                          <Tick pct={Math.round(pace.time * 100)} />
                        ) : null}
                      </span>
                      <b className="flex-none text-[11px] font-semibold tabular-nums text-[var(--foreground)]">
                        {pct}%
                      </b>
                    </span>
                  )}
                  <span className="hidden w-20 flex-none text-right text-[10.5px] tabular-nums text-[var(--muted-foreground)] @xl:block @4xl:w-24">
                    {direction
                      ? `${formatCount(progress.current)}${unitSuffix}`
                      : progress.target > 0
                        ? `${formatCount(progress.current)}/${formatCount(progress.target)}${unitSuffix}`
                        : ""}
                  </span>
                  <span className="hidden w-[56px] flex-none items-center @3xl:flex">
                    {goal.priority !== undefined && goal.priority > 0 && (
                      <span className="inline-flex items-center rounded-full bg-[#FFF6DC] px-2 py-0.5">
                        {Array.from({ length: goal.priority }, (_, i) => (
                          <Star
                            key={i}
                            size={9}
                            className="fill-[#F5B82E] text-[#F5B82E]"
                          />
                        ))}
                      </span>
                    )}
                  </span>
                  <span className="flex w-[76px] flex-none items-center @4xl:w-[104px]">
                    {goal.reward !== undefined && (
                      <span
                        className="inline-block max-w-full truncate rounded-full px-2 py-0.5 align-middle text-[9.5px] font-semibold"
                        style={{ color: "#B8860B", background: "#FBF3DC" }}
                      >
                        🎁 {goal.reward}
                      </span>
                    )}
                  </span>
                  <span className="hidden w-[88px] flex-none items-center @3xl:flex">
                    {!direction && badge ? <PaceBadge badge={badge} /> : null}
                  </span>
                </Link>
                <GoalEditButton initial={{ ...goal, manualProgress: goal.progress, progress }} categories={categories} />
                </div>
              );
            })}
        </GoalsTable>
        </>
      )}
    </Card>
  );
}
