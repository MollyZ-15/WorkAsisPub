"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { modeFromPathname, modePath } from "@/lib/mode";
import PlanMenu from "@/components/taskbook/PlanMenu";
import PlanDialog from "@/components/taskbook/PlanDialog";
import Card from "@/components/ui/Card";
import AddItem from "./AddItem";
import { useTaskbook } from "@/lib/hooks/useTaskbook";
import { plansOnDate } from "@/lib/taskbook/plans";
import { isOverduePlan } from "@/lib/taskbook/overdue";
import { createEntityId } from "@/lib/identity";
import type { TaskbookCommand, TaskPlan } from "@/lib/taskbook/types";
import { useGoalOptions } from "@/lib/hooks/useGoals";
import {
  applyDashboardPlanOrder,
  reorderDashboardPlanIds,
  sortCompletedLast,
  readDashboardPlanOrder,
  writeDashboardPlanOrder,
  type DashboardDropPosition,
} from "@/lib/dashboard/plan-order";

type PlanDrop = { id: string; position: DashboardDropPosition };
type PlanPress = {
  id: string;
  pointerId: number;
  startX: number;
  startY: number;
  x: number;
  y: number;
  timer: number;
  active: boolean;
  element: HTMLElement;
};

/**
 * 仪表盘「今日计划」:taskbook 今日到期任务(与任务书日视图同一口径),
 * 可完成(再点撤销)/添加(排期今天)/编辑/取消排期/删除。全部写操作走 taskbook 命令。
 * 已完成的计划不一直挂着:仅当天完成的还留着(可撤销),更早完成的不再显示。
 * 未完成项可整行长按拖动排序；顺序只存首页本地偏好，完成项自动沉底。
 * 今日事项之后继续显示过去仍未完成的事项，原计划日期标红；两组共用内部滚动区。
 */
export default function TodayPlansCard({ date }: { date: string }) {
  const mode = modeFromPathname(usePathname());
  const taskbook = useTaskbook(mode);
  const goals = useGoalOptions(mode).filter(g => g.status === "active");
  const [editing, setEditing] = useState<TaskPlan | null>(null);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState<TaskbookCommand | null>(null);
  const [unscheduled, setUnscheduled] = useState(false);
  const [planOrder, setPlanOrder] = useState<string[]>([]);
  const [drag, setDrag] = useState<{ id: string; x: number; y: number } | null>(null);
  const [dropHint, setDropHint] = useState<PlanDrop | null>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const dropHintRef = useRef<PlanDrop | null>(null);
  const press = useRef<PlanPress | null>(null);
  const suppressClick = useRef(false);

  async function write(command: TaskbookCommand) {
    if (lock.current) throw new Error("请等待当前操作完成");
    lock.current = true; setBusy(true); setError("");
    try {
      await taskbook.mutate(command);
      setRetry(null);
      setUnscheduled(command.kind === "schedule" && command.changes.some(c => c.schedule.precision === "none"));
    } catch (err) {
      setError(err instanceof Error ? err.message : "操作失败，请重试");
      setRetry(command);
      throw err;
    } finally { lock.current = false; setBusy(false); }
  }

  useEffect(() => {
    // Restore the mode-specific order from browser storage after hydration.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setPlanOrder(readDashboardPlanOrder(mode));
  }, [mode]);

  useEffect(() => {
    const list = listRef.current;
    const preventDragScroll = (event: TouchEvent) => {
      if (press.current?.active && event.cancelable) event.preventDefault();
    };
    list?.addEventListener("touchmove", preventDragScroll, { passive: false });
    return () => {
      list?.removeEventListener("touchmove", preventDragScroll);
      if (press.current) window.clearTimeout(press.current.timer);
    };
  }, []);

  const plans = taskbook.data?.document.plans;
  const orderedPlans = applyDashboardPlanOrder(plans ?? [], planOrder);
  const appleEvents = new Set(taskbook.data?.appleEvents ?? []);
  const items = sortCompletedLast(
    (plans ? plansOnDate(orderedPlans, date) : []).filter(
      (p) =>
        !p.inPool &&
        (p.state !== "done" || p.completedAt?.slice(0, 10) === date),
    ),
  );
  const overdueItems = orderedPlans.filter(
    (p) => !p.inPool && isOverduePlan(p, date, appleEvents),
  );
  const done = items.filter((p) => p.state === "done").length;
  const draggableItems = items.filter((plan) => plan.state === "todo");

  function clearPress() {
    const current = press.current;
    if (!current) return;
    window.clearTimeout(current.timer);
    press.current = null;
    if (current.element.hasPointerCapture?.(current.pointerId))
      current.element.releasePointerCapture(current.pointerId);
    dropHintRef.current = null;
    setDropHint(null);
    setDrag(null);
  }

  function updateDropHint(next: PlanDrop | null, tactile = false) {
    if (
      tactile &&
      next &&
      (dropHintRef.current?.id !== next.id ||
        dropHintRef.current.position !== next.position)
    )
      navigator.vibrate?.(10);
    dropHintRef.current = next;
    setDropHint(next);
  }

  function dropTargetAt(x: number, y: number, draggedId: string): PlanDrop | null {
    const row = document
      .elementFromPoint(x, y)
      ?.closest<HTMLElement>("li[data-today-plan-id][data-plan-sortable='true']");
    if (!row || !listRef.current?.contains(row)) return null;
    const id = row.dataset.todayPlanId;
    if (!id || id === draggedId) return null;
    const rect = row.getBoundingClientRect();
    return {
      id,
      position: y < rect.top + rect.height / 2 ? "before" : "after",
    };
  }

  function startPress(plan: TaskPlan, event: React.PointerEvent<HTMLLIElement>) {
    if (
      busy ||
      plan.state !== "todo" ||
      press.current ||
      (event.pointerType === "mouse" && event.button !== 0)
    )
      return;
    if (
      event.target instanceof Element &&
      event.target.closest(
        "button, a, input, select, textarea, summary, [role='menu'], [role='button']",
      )
    )
      return;

    const element = event.currentTarget;
    const current: PlanPress = {
      id: plan.id,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      x: event.clientX,
      y: event.clientY,
      timer: 0,
      active: false,
      element,
    };
    try {
      element.setPointerCapture(event.pointerId);
    } catch {
      return;
    }
    press.current = current;
    current.timer = window.setTimeout(() => {
      if (press.current !== current) return;
      current.active = true;
      suppressClick.current = true;
      navigator.vibrate?.(10);
      setDrag({ id: current.id, x: current.x, y: current.y });
    }, 420);
  }

  function movePress(event: React.PointerEvent<HTMLLIElement>) {
    const current = press.current;
    if (!current || current.pointerId !== event.pointerId) return;
    current.x = event.clientX;
    current.y = event.clientY;
    if (!current.active) {
      if (Math.hypot(current.x - current.startX, current.y - current.startY) > 10)
        clearPress();
      return;
    }
    event.preventDefault();
    updateDropHint(dropTargetAt(current.x, current.y, current.id), true);
    setDrag({ id: current.id, x: current.x, y: current.y });
  }

  function finishPress(event: React.PointerEvent<HTMLLIElement>) {
    const current = press.current;
    if (!current || current.pointerId !== event.pointerId) return;
    if (!current.active) {
      clearPress();
      return;
    }
    const target = dropTargetAt(current.x, current.y, current.id) ?? dropHintRef.current;
    const draggedId = current.id;
    clearPress();
    if (target) moveTodayPlan(draggedId, target.id, target.position);
    window.setTimeout(() => {
      suppressClick.current = false;
    }, 0);
  }

  function moveTodayPlan(
    draggedId: string,
    targetId: string,
    position: DashboardDropPosition,
  ) {
    const allIds = orderedPlans.map((plan) => plan.id);
    const next = reorderDashboardPlanIds(
      allIds,
      draggableItems.map((plan) => plan.id),
      draggedId,
      targetId,
      position,
    );
    if (next.every((id, index) => id === allIds[index])) return;
    setPlanOrder(next);
    writeDashboardPlanOrder(mode, next);
  }

  const toggle = (plan: TaskPlan) =>
    void write({
      kind: "state",
      id: plan.id,
      state: plan.state === "done" ? "todo" : "done",
    }).catch(() => {});
  const add = async (title: string) => {
    await write({
      kind: "create",
      plan: {
        id: createEntityId("t"),
        goal: null,
        parentId: null,
        title,
        notes: "",
        schedule: { precision: "day", start: date, end: date },
        state: "todo",
        origin: "quick",
        ddl: false,
      },
    });
  };

  const renderPlan = (plan: TaskPlan, overdue = false) => {
    // 导入的日历事件:勾选可用(完成状态仅本地),但编辑/菜单仍只读,不给出必失败的入口。
    const imported = !!plan.importedEvent || appleEvents.has(plan.id);
    const canDrag = !overdue && plan.state === "todo" && !busy;
    const isDragging = drag?.id === plan.id;
    const hint = dropHint?.id === plan.id ? dropHint.position : null;
    return (
    <li
      key={plan.id}
      data-today-plan-id={overdue ? undefined : plan.id}
      data-plan-sortable={canDrag ? "true" : undefined}
      data-drop-position={hint ?? undefined}
      aria-roledescription={canDrag ? "可长按拖动排序的计划" : undefined}
      onPointerDown={overdue ? undefined : (event) => startPress(plan, event)}
      onPointerMove={overdue ? undefined : movePress}
      onPointerUp={overdue ? undefined : finishPress}
      onPointerCancel={overdue ? undefined : clearPress}
      onContextMenu={
        overdue
          ? undefined
          : (event) => {
              if (press.current || drag) event.preventDefault();
            }
      }
      onClickCapture={
        overdue
          ? undefined
          : (event) => {
              if (!suppressClick.current) return;
              event.preventDefault();
              event.stopPropagation();
              suppressClick.current = false;
            }
      }
      className={`flex min-h-8 items-center gap-1.5 px-2 py-1 transition-[box-shadow,opacity] ${
        imported ? "" : " cursor-pointer"
      }${isDragging ? " select-none opacity-40" : ""}`}
      style={
        hint
          ? {
              boxShadow:
                hint === "before"
                  ? "inset 0 2px 0 var(--primary)"
                  : "inset 0 -2px 0 var(--primary)",
            }
          : undefined
      }
      onClick={
        imported
          ? undefined
          : (e) => {
              // PlanMenu 的触发器是 <summary role="button"> 不是 <button>，[role='button'] 必须在排除名单里。
              if (e.target instanceof Element && e.target.closest("button, a, input, select, textarea, [role='menu'], [role='button']")) return;
              setEditing(plan);
            }
      }
    >
      <button
        type="button"
        aria-label={`${plan.title} 完成`}
        aria-pressed={plan.state === "done"}
        disabled={busy || !!plans?.some(p => p.parentId === plan.id)}
        onClick={() => toggle(plan)}
        className="flex min-h-11 min-w-11 flex-none items-center justify-center"
      >
        <span
          className={`flex size-[18px] items-center justify-center rounded-[5px] border text-xs leading-none ${
            plan.state === "done"
              ? "border-[var(--primary)] bg-[var(--primary)] text-white"
              : "border-[var(--muted-foreground)]/60"
          }`}
        >
          {plan.state === "done" ? "✓" : ""}
        </span>
      </button>
      <span
        className={`min-w-0 flex-1 truncate text-[13px] ${
          plan.state === "done"
            ? "text-[var(--muted-foreground)] line-through"
            : ""
        }`}
      >
        {plan.title}
      </span>
      {(!plan.goal || plan.goal.disconnected) && !plan.parentId && !plan.origin && (
        <span className="flex-none rounded bg-[var(--muted)] px-1 text-[10px] text-[var(--muted-foreground)]">临时任务</span>
      )}
      {plan.origin === "apple" && (
        <span className="flex-none text-[11px] text-[var(--muted-foreground)]">· 来自苹果</span>
      )}
      {plan.fromPool && (
        <span className="flex-none text-[11px] text-[var(--muted-foreground)]">· 来自冒险池</span>
      )}
      {overdue && plan.schedule.precision !== "none" && (
        <span
          aria-label={`原计划 ${plan.schedule.end}，已过期`}
          className="flex-none text-[11px] text-red-500"
        >
          {plan.schedule.end}
        </span>
      )}
      {!imported && (
        <PlanMenu plan={plan} derived={!!plans?.some(p => p.parentId === plan.id)} hasChildren={!!plans?.some(p => p.parentId === plan.id)} busy={busy} compact simple onEdit={setEditing} onWrite={write} />
      )}
    </li>
    );
  };

  return (
    <Card
      title="今日计划"
      right={
        plans !== undefined && items.length > 0
          ? `${done}/${items.length}`
          : undefined
      }
    >
      {taskbook.isLoading && (
        <p className="text-sm text-[var(--muted-foreground)]">加载中…</p>
      )}
      {taskbook.error !== undefined && (
        <p className="text-sm text-red-500">加载失败</p>
      )}
      {error && <p role="alert" className="text-sm text-red-600">{error} {retry && <button disabled={busy} className="underline" onClick={() => void write(retry).catch(() => {})}>重试原操作</button>}</p>}
      {unscheduled && <p role="status" className="text-sm">已取消整个计划的排期，保留在 <Link className="underline" href={`${modePath(mode, "/taskbook")}?workspace=goals&exec=month&goal=&parent=#unscheduled`}>未排期</Link></p>}
      {plans !== undefined && items.length === 0 && (
        <p className="text-sm text-[var(--muted-foreground)]">
          今天还没有计划
        </p>
      )}
      <div className="max-h-72 space-y-2 overflow-y-auto">
        <ul ref={listRef} className="divide-y divide-[var(--border)] rounded-xl border border-[var(--border)]">
          {items.map((plan) => renderPlan(plan))}
        </ul>
        {overdueItems.length > 0 && (
          <section aria-label="之前没做的">
            <h3 className="mb-1 text-xs font-medium text-[var(--muted-foreground)]">
              {`之前没做的 (${overdueItems.length})`}
            </h3>
            <ul className="divide-y divide-[var(--border)] rounded-xl border border-[var(--border)]">
              {overdueItems.map((plan) => renderPlan(plan, true))}
            </ul>
          </section>
        )}
      </div>
      <AddItem placeholder="添加今天要做的事…" goals={[]} onAdd={add} />
      {editing && <PlanDialog plan={editing} onClose={() => setEditing(null)}
        hasChildren={!!plans?.some(p => p.parentId === editing.id)}
        goals={goals}
        onDelete={() => write({ kind: "remove", id: editing.id })}
        onSave={plan => write({ kind: "edit", id: plan.id, patch: { title: plan.title, notes: plan.notes, schedule: plan.schedule, ddl: plan.ddl ?? false, ...(plan.goal?.rel !== editing.goal?.rel ? { goal: plan.goal } : {}) } })} />}
      {drag && typeof document !== "undefined" && createPortal(
        <div
          role="status"
          aria-label={`正在移动 ${items.find((plan) => plan.id === drag.id)?.title ?? ""}`}
          className="pointer-events-none fixed left-0 top-0 z-[100] flex h-10 w-[min(420px,calc(100vw-24px))] items-center gap-2 overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--card)] px-3 text-xs text-[var(--foreground)] shadow-[0_12px_32px_rgba(30,27,46,0.16),0_2px_8px_rgba(30,27,46,0.08)]"
          style={{
            transform: `translate(${Math.min(drag.x + 12, window.innerWidth - Math.min(420, window.innerWidth - 24) - 12)}px, ${Math.min(drag.y + 14, window.innerHeight - 56)}px)`,
          }}
        >
          <span
            aria-hidden="true"
            className={`size-[18px] shrink-0 rounded-[5px] border ${
              items.find((plan) => plan.id === drag.id)?.state === "done"
                ? "border-[var(--primary)] bg-[var(--primary)]"
                : "border-[var(--muted-foreground)]/60"
            }`}
          />
          <span className="min-w-0 flex-1 truncate">
            {items.find((plan) => plan.id === drag.id)?.title}
          </span>
          <span aria-hidden="true" className="h-4 w-1 shrink-0 rounded-full bg-[var(--primary)]" />
        </div>,
        document.body,
      )}
    </Card>
  );
}
