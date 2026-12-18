"use client";

import { useEffect, useRef, useState, type MouseEvent } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import IconChip from "@/components/ui/IconChip";
import { modeFromPathname, modePath } from "@/lib/mode";
import type { GoalItem } from "@/lib/hooks/useGoals";
import type {
  NavigationOrder,
  Schedule,
  TaskPlan,
} from "@/lib/taskbook/types";
import { moveItem } from "@/lib/taskbook/context";
import { useViewportFitHeight } from "@/lib/hooks/useViewportFitHeight";
import ClaimForm from "./ClaimForm";
import PlanMenu from "./PlanMenu";

export const uncategorized = "未分类";

const button =
  "min-h-10 rounded-xl border border-[var(--border)] px-3 py-2 text-xs leading-[18px] font-medium hover:bg-[var(--muted)] focus-visible:outline-2 focus-visible:outline-[var(--primary)] disabled:cursor-wait";

export default function GoalRail({
  rail,
  returnTo,
  onRail,
  goals,
  order,
  selectedRel,
  busy,
  sortMode,
  onToggleSort,
  onSelectGoal,
  onGoalContextMenu,
  onSaveOrder,
  onMoveGoal,
  onCreateGoal,
  today,
  poolItems,
  onQuickAdd,
  onClaim,
  onEditPlan,
  onRemovePool,
}: {
  rail: "goals" | "pool";
  returnTo?: string;
  onRail: (rail: "goals" | "pool") => void;
  goals: GoalItem[];
  order: NavigationOrder;
  selectedRel?: string;
  busy: boolean;
  sortMode: boolean;
  onToggleSort: () => void;
  onSelectGoal: (rel: string) => void;
  onGoalContextMenu?: (event: MouseEvent<HTMLElement>, goal: GoalItem) => void;
  onSaveOrder: (next: NavigationOrder) => void;
  onMoveGoal: (rel: string, category: string) => void;
  onCreateGoal: (category: string) => void;
  today: string;
  poolItems: TaskPlan[];
  onQuickAdd: (title: string) => void;
  onClaim: (id: string, schedule: Schedule, goalRel: string | null) => unknown | Promise<unknown>;
  onEditPlan: (plan: TaskPlan) => void;
  onRemovePool: (id: string) => unknown | Promise<unknown>;
}) {
  const mode = modeFromPathname(usePathname());
  const drag = useRef<{
    kind: "category" | "goal";
    id: string;
    category?: string;
  } | null>(null);
  const [quickText, setQuickText] = useState("");
  const [pick, setPick] = useState<string | null>(null);
  const [claimId, setClaimId] = useState<string | null>(null);
  const pressTimer = useRef<number | null>(null);
  const longPressed = useRef(false);
  const railRef = useRef<HTMLElement>(null);
  const categoryPress = useRef<{
    id: string; pointer: number; x: number; y: number; latestY: number;
    element: HTMLElement; timer: number; active: boolean;
    target: string | null; after: boolean; frame: number;
  } | null>(null);
  const suppressCategoryClick = useRef(false);
  const [categoryDrag, setCategoryDrag] = useState<{ id: string; target: string | null; after: boolean } | null>(null);

  function clearCategoryPress() {
    const press = categoryPress.current;
    if (!press) return;
    window.clearTimeout(press.timer);
    cancelAnimationFrame(press.frame);
    categoryPress.current = null;
    if (press.element.hasPointerCapture(press.pointer)) press.element.releasePointerCapture(press.pointer);
    setCategoryDrag(null);
  }

  useEffect(() => {
    const railElement = railRef.current;
    // pan-y allows ordinary scrolling; only an activated hold owns touch movement.
    const preventSortingScroll = (event: TouchEvent) => {
      if (categoryPress.current?.active && event.cancelable) event.preventDefault();
    };
    railElement?.addEventListener("touchmove", preventSortingScroll, { passive: false });
    return () => {
      railElement?.removeEventListener("touchmove", preventSortingScroll);
      if (pressTimer.current !== null) window.clearTimeout(pressTimer.current);
      const press = categoryPress.current;
      if (press) {
        window.clearTimeout(press.timer);
        cancelAnimationFrame(press.frame);
        if (press.element.hasPointerCapture(press.pointer)) press.element.releasePointerCapture(press.pointer);
        categoryPress.current = null;
      }
    };
  }, []);

  useViewportFitHeight(railRef, rail === "pool");

  function trackCategory() {
    const press = categoryPress.current;
    if (!press?.active) return;
    const list = press.element.closest('[aria-label="目标列表"]');
    if (list) {
      const delta = press.latestY < 36 ? -7 : press.latestY > window.innerHeight - 36 ? 7 : 0;
      if (delta) window.scrollBy(0, delta);
      const rows = Array.from(list.querySelectorAll<HTMLElement>("summary[data-category]"));
      const candidates = rows.filter(row => row.dataset.category !== uncategorized && row.dataset.category !== press.id);
      const row = candidates.find(row => press.latestY < row.getBoundingClientRect().bottom) ?? candidates.at(-1);
      if (row) {
        const rect = row.getBoundingClientRect();
        press.target = row.dataset.category!;
        press.after = press.latestY > rect.top + rect.height / 2;
        setCategoryDrag(previous => previous?.target === press.target && previous.after === press.after
          ? previous : { id: press.id, target: press.target, after: press.after });
      }
    }
    press.frame = requestAnimationFrame(trackCategory);
  }

  function pressStart() {
    pressTimer.current = window.setTimeout(() => {
      longPressed.current = true;
      onToggleSort();
    }, 500);
  }
  function pressEnd() {
    if (pressTimer.current !== null) {
      window.clearTimeout(pressTimer.current);
      pressTimer.current = null;
    }
  }
  function clickGoal(rel: string) {
    if (longPressed.current) {
      longPressed.current = false;
      return;
    }
    onSelectGoal(rel);
  }

  const categories = [
    ...new Set(goals.map((g) => g.category || uncategorized)),
  ].sort((a, b) => {
    if (a === uncategorized) return 1;
    if (b === uncategorized) return -1;
    const ai = order.categories.indexOf(a),
      bi = order.categories.indexOf(b);
    return (
      (ai < 0 ? Infinity : ai) - (bi < 0 ? Infinity : bi) || a.localeCompare(b)
    );
  });
  const grouped = categories.map((category) => ({
    category,
    items: goals
      .filter((g) => (g.category || uncategorized) === category)
      .sort((a, b) => {
        const custom = order.goals[category];
        if (custom?.mode === "custom") {
          const ai = custom.rels.indexOf(a.rel),
            bi = custom.rels.indexOf(b.rel);
          const difference =
            (ai < 0 ? Infinity : ai) - (bi < 0 ? Infinity : bi);
          if (difference) return difference;
        }
        return (
          (b.priority ?? 0) - (a.priority ?? 0) ||
          a.title.localeCompare(b.title)
        );
      }),
  }));

  function reorderCategory(source: string, target: string) {
    if (source === uncategorized || target === uncategorized) return;
    onSaveOrder({ ...order, categories: moveItem(categories, source, target) });
  }
  function reorderGoal(category: string, source: string, target: string) {
    const rels =
      grouped.find((g) => g.category === category)?.items.map((g) => g.rel) ??
      [];
    if (!rels.includes(source) || !rels.includes(target)) return;
    onSaveOrder({
      ...order,
      goals: {
        ...order.goals,
        [category]: { mode: "custom", rels: moveItem(rels, source, target) },
      },
    });
  }

  function moveGoalToCategory(rel: string, category: string) {
    onMoveGoal(rel, category === uncategorized ? "" : category);
  }

  function submitQuickAdd() {
    const title = quickText.trim();
    if (!title || busy) return;
    onQuickAdd(title);
    setQuickText("");
  }
  function openClaim(item: TaskPlan) {
    setClaimId(item.id);
  }
  async function confirmClaim(schedule: Schedule, goalRel: string | null) {
    if (!claimId || busy) return;
    if ((await onClaim(claimId, schedule, goalRel)) === false) return;
    setClaimId(null);
    setPick(null);
  }
  function rollPick() {
    if (!poolItems.length) return;
    const candidates = poolItems.filter((p) => p.id !== pick);
    const source = candidates.length ? candidates : poolItems;
    setPick(source[Math.floor(Math.random() * source.length)].id);
  }

  function poolCard(item: TaskPlan) {
    const picked = pick === item.id;
    const claiming = claimId === item.id;
    return (
      <div
        key={item.id}
        className={`rounded-lg border border-dashed px-2 py-1 text-xs leading-[18px] ${picked ? "border-[var(--primary)] ring-1 ring-[var(--primary)]" : "border-[var(--border)]"}`}
      >
        <div className="flex items-center gap-2">
          <div className="min-w-0 flex-1">
            <p className="line-clamp-2 break-words" title={item.title}>{item.title}</p>
            {item.goal && !item.goal.disconnected && (
              <p className="text-[11px] leading-4 text-[var(--muted-foreground)]">
                挂在「{goals.find((g) => g.rel === item.goal?.rel)?.title ?? item.goal.rel}」
              </p>
            )}
          </div>
          {!claiming && (
            <PlanMenu plan={item} derived={false} busy={busy} compact
              onClaim={() => openClaim(item)} onEdit={onEditPlan}
              onWrite={() => onRemovePool(item.id)} onReroll={picked ? rollPick : undefined} />
          )}
        </div>
        {item.notes && (
          <p className="mt-0.5 line-clamp-2 whitespace-pre-wrap break-words text-[11px] leading-4 text-[var(--muted-foreground)]">
            {item.notes}
          </p>
        )}
        {claiming && (
          <ClaimForm
            today={today}
            goals={goals}
            defaultGoal={
              item.goal && !item.goal.disconnected ? item.goal.rel : ""
            }
            busy={busy}
            onConfirm={confirmClaim}
            onCancel={() => { if (!busy) setClaimId(null); }}
          />
        )}
      </div>
    );
  }

  return (
    <aside ref={railRef} aria-label="目标与冒险池" className={`flex min-h-0 min-w-0 flex-col gap-2 ${rail === "pool" ? "h-[min(28rem,60dvh)] md:h-[min(36rem,var(--rail-h,calc(100dvh_-_3rem)))] lg:h-[var(--rail-h,calc(100dvh_-_3rem))]" : ""}`}>
      <nav
        aria-label="左栏页签"
        className="flex shrink-0 gap-1 border-b border-[var(--border)] pb-2"
      >
        <button
          aria-pressed={rail === "goals"}
          onClick={() => onRail("goals")}
          className={`${button} ${rail === "goals" ? "bg-[var(--muted)] font-semibold text-[var(--primary)]" : ""}`}
        >
          目标
        </button>
        <button
          aria-pressed={rail === "pool"}
          onClick={() => onRail("pool")}
          className={`${button} ${rail === "pool" ? "bg-[var(--muted)] font-semibold text-[var(--primary)]" : ""}`}
        >
          冒险池{poolItems.length ? ` · ${poolItems.length}` : ""}
        </button>
      </nav>
      {rail === "goals" ? (
        <button
          className={`${button} w-full shrink-0 border-[var(--primary)] text-[var(--primary)]`}
          disabled={busy}
          onClick={() => onCreateGoal("")}
        >
          ＋ 新建目标
        </button>
      ) : (
        <input
          aria-label="丢个想法进池"
          placeholder="＋ 丢个想法进池…"
          value={quickText}
          onChange={(e) => setQuickText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") submitQuickAdd();
          }}
          className="min-h-10 w-full shrink-0 rounded-xl border border-[var(--border)] bg-[var(--card)] px-3 py-2 text-xs leading-[18px] outline-none focus-visible:outline-2 focus-visible:outline-[var(--primary)]"
        />
      )}
      {rail === "pool" ? (
        <div className="flex min-h-0 flex-1 flex-col gap-2">
          <button
            className={`${button} w-full shrink-0 disabled:opacity-40`}
            disabled={!poolItems.length}
            onClick={rollPick}
          >
            🎲 抽一个
          </button>
          <div role="region" aria-label="冒险池列表" className="min-h-0 flex-1 space-y-1.5 overflow-y-auto overscroll-contain">
          {poolItems.map(poolCard)}
          {!poolItems.length && (
            <p className="rounded-xl border border-dashed border-[var(--border)] p-4 text-[11px] leading-4 text-[var(--muted-foreground)]">
              池子是空的。在上面丢一句话，不知道干嘛的时候再来抽一个。
            </p>
          )}
          </div>
        </div>
      ) : (
        <>
          <p title="右侧数字为完成进度；长按调整顺序，可直接拖到其他分类" className="text-[11px] leading-4 text-[var(--muted-foreground)]">
            右侧为进度 · 长按排序
            {sortMode && "（再次长按退出）"}
          </p>
          <div role="region" aria-label="目标列表" className="space-y-0.5">
          {grouped.map(({ category, items }) => (
            <details
              open
              key={category}
              className={`group/category rounded-lg border border-[var(--border)] p-1 ${categoryDrag?.id === category ? "bg-[var(--muted)]" : ""}`}
              onDragOver={(e) => {
                if (
                  drag.current?.kind === "category" &&
                  category !== uncategorized
                )
                  e.preventDefault();
                else if (
                  drag.current?.kind === "goal" &&
                  drag.current.category !== category
                )
                  e.preventDefault();
              }}
              onDrop={(e) => {
                e.preventDefault();
                if (drag.current?.kind === "category")
                  reorderCategory(drag.current.id, category);
                else if (
                  drag.current?.kind === "goal" &&
                  drag.current.category !== category
                )
                  moveGoalToCategory(drag.current.id, category);
                drag.current = null;
              }}
            >
              <summary
                data-category={category}
                onPointerDown={(e) => {
                  if (busy || category === uncategorized || !e.isPrimary || e.button !== 0) return;
                  clearCategoryPress();
                  suppressCategoryClick.current = false;
                  const press = { id: category, pointer: e.pointerId, x: e.clientX, y: e.clientY, latestY: e.clientY,
                    element: e.currentTarget, timer: 0, active: false, target: null as string | null, after: false, frame: 0 };
                  categoryPress.current = press;
                  press.timer = window.setTimeout(() => {
                    press.active = true;
                    suppressCategoryClick.current = true;
                    press.element.setPointerCapture(press.pointer);
                    setCategoryDrag({ id: category, target: null, after: false });
                    press.frame = requestAnimationFrame(trackCategory);
                  }, 500);
                }}
                onPointerMove={(e) => {
                  const press = categoryPress.current;
                  if (!press || press.pointer !== e.pointerId) return;
                  if (!press.active && Math.hypot(e.clientX - press.x, e.clientY - press.y) > 8) clearCategoryPress();
                  else press.latestY = e.clientY;
                }}
                onPointerUp={() => {
                  const press = categoryPress.current;
                  if (press?.active && press.target && !busy) {
                    const next = categories.filter(item => item !== press.id);
                    next.splice(next.indexOf(press.target) + (press.after ? 1 : 0), 0, press.id);
                    if (next.join("\n") !== categories.join("\n")) onSaveOrder({ ...order, categories: next });
                  }
                  clearCategoryPress();
                }}
                onPointerCancel={clearCategoryPress}
                onLostPointerCapture={clearCategoryPress}
                onClick={(e) => {
                  if (suppressCategoryClick.current) {
                    e.preventDefault();
                    suppressCategoryClick.current = false;
                  }
                }}
                onContextMenu={(e) => { if (categoryPress.current?.active) e.preventDefault(); }}
                draggable={category !== uncategorized && !busy}
                onDragStart={(e) => {
                  if (categoryPress.current?.active) { e.preventDefault(); return; }
                  clearCategoryPress();
                  drag.current = { kind: "category", id: category };
                  e.dataTransfer.setData("text/plain", category);
                }}
                onDragEnd={() => { drag.current = null; }}
                style={categoryDrag?.target === category ? { boxShadow: `inset 0 ${categoryDrag.after ? "-1px" : "1px"} 0 var(--primary)` } : undefined}
                className="min-h-7 touch-pan-y select-none cursor-pointer break-words px-1.5 py-0.5 text-[11px] leading-4 font-normal text-[var(--muted-foreground)]"
              >
                {category}
              </summary>
              {items.map((goal, index) => (
                <div
                  key={goal.rel}
                  draggable={!busy}
                  onPointerDown={(e) => { if (e.isPrimary && e.button === 0) pressStart(); }}
                  onPointerUp={pressEnd}
                  onPointerLeave={pressEnd}
                  onPointerCancel={pressEnd}
                  onDragStart={(e) => {
                    e.stopPropagation();
                    drag.current = { kind: "goal", id: goal.rel, category };
                    e.dataTransfer.setData("text/plain", goal.rel);
                  }}
                  onDragOver={(e) => {
                    if (drag.current?.kind === "goal") e.preventDefault();
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    if (drag.current?.kind === "goal") {
                      if (drag.current.category === category)
                        reorderGoal(category, drag.current.id, goal.rel);
                      else moveGoalToCategory(drag.current.id, category);
                    }
                    drag.current = null;
                  }}
                  className={`rounded-lg px-1 ${selectedRel === goal.rel ? "bg-[var(--muted)]" : ""}`}
                >
                  <button
                    title={goal.title}
                    aria-current={
                      selectedRel === goal.rel ? "page" : undefined
                    }
                    className="flex min-h-8 w-full items-center justify-between gap-1.5 px-1 py-0.5 text-left text-xs leading-[18px] font-normal aria-[current=page]:font-medium"
                    onClick={() => clickGoal(goal.rel)}
                    onContextMenu={onGoalContextMenu ? (event) => onGoalContextMenu(event, goal) : undefined}
                  >
                    <IconChip name={goal.icon ?? "target"} tint={goal.iconTint} size={18} />
                    <span className="min-w-0 flex-1 break-words">{goal.title}</span>
                    <span className="shrink-0 text-[11px] leading-4 font-normal tabular-nums text-[var(--muted-foreground)]">
                      {goal.mode === "direction"
                        ? "方向"
                        : `${Math.round(goal.progress.value * 100)}%`}
                    </span>
                  </button>
                  {sortMode && (
                  <div className="flex justify-end gap-1">
                    <button
                      aria-label={`${goal.title} 上移`}
                      disabled={busy || index === 0}
                      onClick={() =>
                        reorderGoal(category, goal.rel, items[index - 1].rel)
                      }
                      className={`min-h-9 px-2 text-[11px] text-[var(--muted-foreground)] ${index === 0 ? "opacity-30" : ""}`}
                    >
                      上移
                    </button>
                    <button
                      aria-label={`${goal.title} 下移`}
                      disabled={busy || index === items.length - 1}
                      onClick={() =>
                        reorderGoal(category, goal.rel, items[index + 1].rel)
                      }
                      className={`min-h-9 px-2 text-[11px] text-[var(--muted-foreground)] ${index === items.length - 1 ? "opacity-30" : ""}`}
                    >
                      下移
                    </button>
                  </div>
                  )}
                </div>
              ))}
            </details>
          ))}
          <Link
            href={modePath(mode, `/goals?returnTo=${encodeURIComponent(returnTo ?? modePath(mode, "/taskbook"))}`)}
            className="block p-2 text-xs text-[var(--muted-foreground)] underline"
          >
            所有目标与归档
          </Link>
          </div>
        </>
      )}
    </aside>
  );
}
