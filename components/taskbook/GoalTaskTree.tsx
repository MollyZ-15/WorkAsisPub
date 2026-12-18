"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { TaskPlan } from "@/lib/taskbook/types";
import { branchProgress } from "@/lib/taskbook/tree";

export type TreeDrop = { dragId: string; targetId: string; zone: "before" | "after" | "into" };

export default function GoalTaskTree({ plans, renderPlan, renderDragPreview, appleEvents, busy, onTreeDrop }: {
  plans: TaskPlan[];
  appleEvents?: ReadonlySet<string>;
  renderPlan: (plan: TaskPlan) => ReactNode;
  renderDragPreview?: (plan: TaskPlan) => ReactNode;
  busy?: boolean;
  /** 目标自身行：上沿 before / 中间 into / 下沿 after。 */
  onTreeDrop?: (drop: TreeDrop) => void;
}) {
  const ids = new Set(plans.map(plan => plan.id));
  const children = new Map<string | null, TaskPlan[]>();
  for (const plan of plans) {
    const parent = plan.parentId && ids.has(plan.parentId) ? plan.parentId : null;
    children.set(parent, [...(children.get(parent) ?? []), plan]);
  }
  // 同层级内已打钩排在未打钩后面;组内保持原有(手动)顺序不变
  for (const [parent, list] of children) {
    children.set(parent, [
      ...list.filter(plan => plan.state !== "done"),
      ...list.filter(plan => plan.state === "done"),
    ]);
  }

  const byId = new Map(plans.map(p => [p.id, p]));
  function isDescendant(ancestorId: string, maybeDescendantId: string): boolean {
    let current = byId.get(maybeDescendantId);
    const seen = new Set<string>();
    while (current?.parentId && !seen.has(current.id)) {
      if (current.parentId === ancestorId) return true;
      seen.add(current.id);
      current = byId.get(current.parentId);
    }
    return false;
  }

  const dragId = useRef<string | null>(null);
  const treeRef = useRef<HTMLUListElement>(null);
  const [hover, setHover] = useState<{ id: string; zone: TreeDrop["zone"] } | null>(null);
  const hoverRef = useRef<typeof hover>(null);
  const previewRef = useRef<HTMLDivElement>(null);
  const [nativeDragId, setNativeDragId] = useState<string | null>(null);
  const [touchDrag, setTouchDrag] = useState<{ id: string; x: number; y: number } | null>(null);
  const press = useRef<{
    id: string; pointer: number; startX: number; startY: number; x: number; y: number;
    timer: number; active: boolean; element: HTMLElement;
  } | null>(null);
  const suppressClick = useRef(false);

  function clearPress() {
    const current = press.current;
    if (!current) return;
    window.clearTimeout(current.timer);
    press.current = null;
    if (current.element.hasPointerCapture(current.pointer)) current.element.releasePointerCapture(current.pointer);
    setTouchDrag(null);
    updateHover(null);
  }

  function clearPointerPress() {
    clearPress();
    setNativeDragId(null);
  }

  useEffect(() => {
    const tree = treeRef.current;
    const preventSortingScroll = (event: TouchEvent) => {
      if (press.current?.active && event.cancelable) event.preventDefault();
    };
    tree?.addEventListener("touchmove", preventSortingScroll, { passive: false });
    return () => {
      tree?.removeEventListener("touchmove", preventSortingScroll);
      if (press.current) window.clearTimeout(press.current.timer);
    };
  }, []);

  function zoneAt(y: number, row: HTMLElement): TreeDrop["zone"] {
    const rect = row.getBoundingClientRect();
    const ratio = (y - rect.top) / Math.max(rect.height, 1);
    return ratio < 0.25 ? "before" : ratio > 0.75 ? "after" : "into";
  }

  function updateHover(next: typeof hover, tactile = false) {
    if (tactile && next?.zone === "into" && (hoverRef.current?.id !== next.id || hoverRef.current.zone !== "into")) {
      navigator.vibrate?.(10);
    }
    hoverRef.current = next;
    setHover(next);
  }

  function targetAt(x: number, y: number, dragging: string) {
    const row = document.elementFromPoint(x, y)?.closest<HTMLElement>("li[data-tree-plan-id]");
    if (!row || !treeRef.current?.contains(row)) return null;
    const id = row.dataset.treePlanId!;
    if (id === dragging || isDescendant(dragging, id)) return null;
    const ownRow = row.querySelector<HTMLElement>(":scope > [data-tree-row]");
    return ownRow ? { id, zone: zoneAt(y, ownRow) } : null;
  }

  function trackTouch() {
    const current = press.current;
    if (!current?.active) return;
    const target = targetAt(current.x, current.y, current.id);
    updateHover(target, true);
    setTouchDrag({ id: current.id, x: current.x, y: current.y });
  }

  function dragPreview(plan: TaskPlan) {
    return (
      <div
        ref={previewRef}
        role="status"
        aria-label={`正在移动 ${plan.title}`}
        className={`pointer-events-none flex h-11 items-center overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--card)] px-3 text-xs text-[var(--foreground)] shadow-[0_12px_32px_rgba(30,27,46,0.16),0_2px_8px_rgba(30,27,46,0.08)] ${hover?.zone === "into" ? "gap-2" : "gap-2.5"}`}
      >
        {hover?.zone === "into" ? <>
          <span aria-hidden="true" className="shrink-0 text-sm text-[var(--primary)]">↳</span>
          <span className="shrink-0 text-[11px] font-medium text-[var(--primary-strong)]">放入此计划下</span>
          <span className="min-w-0 flex-1 truncate text-[var(--muted-foreground)]">{plan.title}</span>
        </> : renderDragPreview ? renderDragPreview(plan) : <>
          <span aria-hidden="true" className={`size-3.5 shrink-0 rounded-[4px] border ${plan.state === "done" ? "border-[var(--primary)] bg-[var(--primary)]" : "border-[var(--muted-foreground)] bg-transparent"}`} />
          <span className={`min-w-0 flex-1 truncate ${plan.state === "done" ? "line-through opacity-60" : ""}`}>{plan.title}</span>
          <span className="shrink-0 rounded-md bg-[var(--muted)] px-1.5 py-0.5 text-[10px] text-[var(--muted-foreground)]">{plan.parentId ? "子计划" : "计划"}</span>
        </>}
        <span aria-hidden="true" className="h-4 w-1 shrink-0 rounded-full bg-[var(--primary)]" />
      </div>
    );
  }

  function zoneOf(event: React.DragEvent<HTMLElement>): TreeDrop["zone"] {
    const row = event.currentTarget.querySelector<HTMLElement>(":scope > [data-tree-row]");
    return row ? zoneAt(event.clientY, row) : "into";
  }

  function branch(plan: TaskPlan): ReactNode {
    const descendants = children.get(plan.id) ?? [];
    const progress = descendants.length ? branchProgress(plans, plan.id, appleEvents) : null;
    const interactive = !!onTreeDrop && !busy;
    const hoverZone = hover?.id === plan.id ? hover.zone : null;
    return (
      <li
        key={plan.id}
        data-tree-plan-id={plan.id}
        className={`min-w-0 rounded-lg ${nativeDragId === plan.id || touchDrag?.id === plan.id ? "opacity-40" : ""}`}
        draggable={interactive && !plan.importedEvent}
        onDragStart={(e) => {
          if (!interactive) { e.preventDefault(); return; }
          e.stopPropagation();
          dragId.current = plan.id;
          e.dataTransfer.setData("application/x-taskbook-plan", plan.id);
          e.dataTransfer.effectAllowed = "move";
          setNativeDragId(plan.id);
          const preview = previewRef.current;
          if (preview) {
            const rect = e.currentTarget.getBoundingClientRect();
            e.dataTransfer.setDragImage(preview, Math.min(e.clientX - rect.left, 120), 22);
          }
        }}
        onDrag={(e) => {
          const preview = previewRef.current;
          if (!preview || nativeDragId !== plan.id) return;
          const rect = e.currentTarget.getBoundingClientRect();
          e.dataTransfer.setDragImage(preview, Math.min(e.clientX - rect.left, 120), 22);
        }}
        onDragEnd={() => { dragId.current = null; setNativeDragId(null); updateHover(null); clearPress(); }}
        onPointerDown={(e) => {
          if (!interactive || plan.importedEvent || e.button !== 0) return;
          if (e.pointerType === "mouse") return;
          e.stopPropagation();
          clearPointerPress();
          const element = e.currentTarget;
          element.setPointerCapture(e.pointerId);
          const current = { id: plan.id, pointer: e.pointerId, startX: e.clientX, startY: e.clientY, x: e.clientX, y: e.clientY, timer: 0, active: false, element };
          current.timer = window.setTimeout(() => {
            if (press.current !== current) return;
            current.active = true;
            suppressClick.current = true;
            setTouchDrag({ id: plan.id, x: current.x, y: current.y });
          }, 450);
          press.current = current;
        }}
        onPointerMove={(e) => {
          const current = press.current;
          if (!current || current.pointer !== e.pointerId) return;
          e.stopPropagation();
          current.x = e.clientX; current.y = e.clientY;
          if (!current.active && Math.hypot(e.clientX - current.startX, e.clientY - current.startY) > 10) {
            clearPress();
            return;
          }
          if (current.active) trackTouch();
        }}
        onPointerUp={(e) => {
          const current = press.current;
          if (!current || current.pointer !== e.pointerId) { setNativeDragId(null); return; }
          e.stopPropagation();
          const target = current.active ? targetAt(current.x, current.y, current.id) : null;
          const zone = target && hoverRef.current?.id === target.id ? hoverRef.current.zone : target?.zone;
          clearPointerPress();
          if (target && zone) onTreeDrop?.({ dragId: current.id, targetId: target.id, zone });
          if (current.active) window.setTimeout(() => { suppressClick.current = false; }, 0);
        }}
        onPointerCancel={(e) => {
          e.stopPropagation();
          // Native HTML dragging cancels its pointer; keep its preview until dragend.
          if (!dragId.current) clearPointerPress();
        }}
        onClickCapture={(e) => {
          if (!suppressClick.current) return;
          e.preventDefault(); e.stopPropagation(); suppressClick.current = false;
        }}
        onDragOver={(e) => {
          const dragging = dragId.current;
          if (!interactive || !dragging || dragging === plan.id || isDescendant(dragging, plan.id)) return;
          e.preventDefault();
          e.stopPropagation();
          updateHover({ id: plan.id, zone: zoneOf(e) });
        }}
        onDragLeave={() => updateHover(hoverRef.current?.id === plan.id ? null : hoverRef.current)}
        onDrop={(e) => {
          e.preventDefault();
          e.stopPropagation();
          const dragging = dragId.current;
          const zone = hoverRef.current?.id === plan.id ? hoverRef.current.zone : zoneOf(e);
          updateHover(null);
          dragId.current = null;
          if (!dragging || dragging === plan.id || isDescendant(dragging, plan.id)) return;
          onTreeDrop?.({ dragId: dragging, targetId: plan.id, zone });
        }}
      >
        <div
          data-tree-row
          data-drop-zone={hoverZone ?? undefined}
          className={`relative rounded-lg ${hoverZone === "into" ? "bg-[var(--violet-faint)] pl-4 outline-2 outline-[var(--primary)] before:absolute before:left-1.5 before:top-1/2 before:-translate-y-1/2 before:text-xs before:text-[var(--primary)] before:content-['↳']" : ""}`}
          style={hoverZone === "before" ? { boxShadow: "inset 0 2px 0 var(--primary)" } : hoverZone === "after" ? { boxShadow: "inset 0 -2px 0 var(--primary)" } : undefined}
        >{renderPlan(plan)}</div>
        {descendants.length > 0 && (
          <details open className="ml-2 pl-2 sm:ml-4">
            <summary
              aria-label={`${plan.title} 子计划`}
              className="min-h-6 cursor-pointer py-0.5 text-[11px] leading-4 tabular-nums text-[var(--muted-foreground)] focus-visible:outline-2 focus-visible:outline-[var(--primary)]"
            >
              子计划 {progress?.current}/{progress?.target}
            </summary>
            <ul className="min-w-0">
              {descendants.map(branch)}
            </ul>
          </details>
        )}
      </li>
    );
  }
  const draggedPlan = touchDrag ? byId.get(touchDrag.id) : nativeDragId ? byId.get(nativeDragId) : null;
  return (
    <>
      <ul ref={treeRef} aria-label="完整目标任务树" className="min-w-0 divide-y divide-[var(--border)]">
        {(children.get(null) ?? []).map(branch)}
      </ul>
      {typeof document !== "undefined" && createPortal(
        <div
          aria-hidden={!touchDrag}
          className="pointer-events-none fixed left-0 top-0 z-[100] w-[min(420px,calc(100vw-24px))]"
          style={touchDrag ? {
            transform: `translate(${Math.min(touchDrag.x + 12, window.innerWidth - Math.min(420, window.innerWidth - 24) - 12)}px, ${Math.min(touchDrag.y + 14, window.innerHeight - 56)}px)`,
          } : { transform: "translate(-1000px, -1000px)" }}
        >
          {draggedPlan ? dragPreview(draggedPlan) : null}
        </div>,
        document.body,
      )}
    </>
  );
}
