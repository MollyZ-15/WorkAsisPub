"use client";

import { useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import dayjs from "dayjs";
import type { TaskbookCommand, TaskPlan } from "@/lib/taskbook/types";
import { shiftSchedule } from "@/lib/plan-view";
import type { RangeSelection } from "@/lib/taskbook/range-select";
import RangeCalendar from "./RangeCalendar";

const button =
  "min-h-10 rounded-xl border border-[var(--border)] px-3 py-2 text-xs hover:bg-[var(--muted)] focus-visible:outline-2 focus-visible:outline-[var(--primary)]";

export default function PlanMenu({
  plan,
  derived,
  busy,
  compact,
  onWrite,
  onEdit,
  hasChildren = derived,
  onClaim,
  onReroll,
  simple = false,
  remote = false,
  inline = false,
}: {
  plan: TaskPlan;
  derived: boolean;
  busy: boolean;
  compact: boolean | "cell" | "row";
  onWrite: (command: TaskbookCommand) => unknown | Promise<unknown>;
  onEdit: (plan: TaskPlan) => void;
  hasChildren?: boolean;
  onClaim?: () => void;
  onReroll?: () => void;
  simple?: boolean;
  remote?: boolean;
  inline?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [portalHost, setPortalHost] = useState<Element | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  // 改期弹层：view 切到 calendar 时菜单内容换成迷你日历；calValue 是弹层内的
  // 乐观显示值（每次点选先本地更新再落盘），touched 区分「还没点」与「已改过」的提示文案。
  const [view, setView] = useState<"actions" | "calendar">("actions");
  const [calValue, setCalValue] = useState<RangeSelection | null>(null);
  const [touched, setTouched] = useState(false);
  const lock = useRef(false);
  const trigger = useRef<HTMLElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const menuId = useId();
  const disabled = busy || pending;
  useLayoutEffect(() => {
    if (!open || !menu.current || !trigger.current) return;
    const popup = menu.current;
    if (inline) {
      popup.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus({ preventScroll: true });
      function dismiss(event: MouseEvent) {
        if (event.target instanceof Node && !popup.contains(event.target) && !trigger.current?.contains(event.target) && !lock.current) setOpen(false);
      }
      document.addEventListener("click", dismiss);
      return () => document.removeEventListener("click", dismiss);
    }
    // The rail and calendar cells clip descendants; position the portal in viewport coordinates.
    const anchor = trigger.current.getBoundingClientRect();
    const bounds = popup.getBoundingClientRect();
    popup.style.left = `${Math.max(8, Math.min(anchor.right - bounds.width, window.innerWidth - bounds.width - 8))}px`;
    popup.style.top = `${Math.max(8, Math.min(anchor.bottom + 4, window.innerHeight - bounds.height - 8))}px`;
    popup.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus({ preventScroll: true });
    function dismiss(event: Event) {
      if (event.type === "scroll") {
        if (event.target instanceof Node && popup.contains(event.target)) return;
        // 点击被裁在滚动容器边上的那一行时，浏览器会先把焦点行滚进视野——这是同步发生的，
        // 所以上面的定位拿到的已经是滚完的锚点；但它的 scroll 事件要到下一帧才派发，
        // 会把刚打开的菜单当成「用户滚走了」关掉。锚点没真的移位就不算关闭理由。
        const now = trigger.current?.getBoundingClientRect();
        if (now && Math.abs(now.top - anchor.top) < 1 && Math.abs(now.left - anchor.left) < 1) return;
      }
      if (popup.contains(document.activeElement)) trigger.current?.focus({ preventScroll: true });
      setOpen(false);
    }
    window.addEventListener("scroll", dismiss, true);
    window.addEventListener("resize", dismiss);
    // 弹层内容每次提交都会重渲染，焦点格子的 DOM 节点可能被替换、焦点掉回 body——
    // 那时 details 的 onKeyDown 收不到 Esc（事件不经过 portal 的 DOM 子树），
    // 所以在 document 上兜底；焦点在弹层内时仍由 details 的 onKeyDown 先处理。
    function dismissOnEscape(event: KeyboardEvent) {
      if (event.key === "Escape" && !lock.current) {
        setOpen(false);
        setView("actions");
        trigger.current?.focus({ preventScroll: true });
      }
    }
    document.addEventListener("keydown", dismissOnEscape);
    return () => {
      window.removeEventListener("scroll", dismiss, true);
      window.removeEventListener("resize", dismiss);
      document.removeEventListener("keydown", dismissOnEscape);
    };
  }, [open, inline]);
  async function write(command: TaskbookCommand) {
    if (disabled || lock.current) return;
    lock.current = true;
    setPending(true);
    setError("");
    try {
      if ((await onWrite(command)) === false) throw new Error("操作未确认，请重试或刷新后检查。");
      setOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "操作失败，请重试");
      setOpen(true);
    } finally {
      lock.current = false;
      setPending(false);
    }
  }
  const tomorrow = dayjs().add(1, "day").format("YYYY-MM-DD");
  const today = dayjs().format("YYYY-MM-DD");
  const canQuickShift =
    !plan.inPool &&
    plan.state === "todo" &&
    plan.schedule.precision === "day" &&
    plan.schedule.start !== tomorrow;
  const canPullToday =
    !plan.inPool &&
    plan.state === "todo" &&
    plan.schedule.precision === "day" &&
    plan.schedule.end < today;
  const canReschedule = !plan.inPool && plan.schedule.precision !== "month";
  function openCalendar() {
    setCalValue(
      plan.schedule.precision === "day"
        ? { start: plan.schedule.start, end: plan.schedule.end }
        : null,
    );
    setTouched(false);
    setError("");
    setView("calendar");
  }
  // 与 write() 不同：日历点选是乐观提交，成功后弹层保持打开（可继续扩区间）。
  async function commitRange(range: RangeSelection) {
    setCalValue(range);
    setTouched(true);
    if (disabled || lock.current) return;
    lock.current = true;
    setPending(true);
    setError("");
    try {
      if ((await onWrite({ kind: "schedule", changes: [{ id: plan.id, schedule: { precision: "day", start: range.start, end: range.end } }] })) === false) throw new Error("操作未确认，请重试或刷新后检查。");
    } catch (err) {
      setError(err instanceof Error ? err.message : "操作失败，请重试");
    } finally {
      lock.current = false;
      setPending(false);
    }
  }
  const actions = (
      <div
        ref={menu}
        id={menuId}
        role="group"
        aria-label={`${plan.title} 更多操作`}
        className={`${view === "calendar" ? (inline ? "static w-60 max-w-none" : "fixed w-64 max-w-[calc(100vw-16px)] max-h-[calc(100dvh-16px)]") : inline ? "static w-auto max-w-[110px]" : "fixed w-44 max-w-[calc(100vw-16px)] max-h-[calc(100dvh-16px)]"} z-50 grid overflow-y-auto gap-1 rounded-xl border border-[var(--border)] bg-[var(--card)] p-2 shadow-lg`}
      >
        {view === "calendar" ? (
          <>
            <div className="flex items-center justify-between gap-1">
              <button className="min-h-8 rounded-lg px-2 py-1 text-xs text-[var(--muted-foreground)]" disabled={disabled} onClick={() => { setView("actions"); setError(""); }}>‹ 返回</button>
              <span className="text-xs font-semibold">改期</span>
              <button className="min-h-8 rounded-lg px-2 py-1 text-xs font-semibold text-[var(--primary-strong)]" disabled={disabled} onClick={() => { setOpen(false); setView("actions"); trigger.current?.focus({ preventScroll: true }); }}>完成</button>
            </div>
            {error && <p role="alert" className="text-xs text-red-600">{error}</p>}
            <RangeCalendar value={calValue} onSelect={(range) => void commitRange(range)} busy={disabled} />
            <p className="text-xs text-[var(--muted-foreground)]" aria-live="polite">
              {touched && calValue
                ? calValue.start === calValue.end
                  ? `已改到 ${calValue.start} · 再点一天可拉成区间`
                  : `已改到 ${calValue.start}–${calValue.end}`
                : "点选日期即改期"}
            </p>
          </>
        ) : (
          <>
        {error && <p role="alert" className="text-xs text-red-600">{error}</p>}
        {onClaim && <button className={button} disabled={disabled} onClick={() => { setOpen(false); onClaim(); }}>领取</button>}
        <button
          className={button}
          disabled={disabled}
          onClick={() => { trigger.current?.focus({ preventScroll: true }); setOpen(false); onEdit(plan); }}
        >
          编辑
        </button>
        {canPullToday && (
          <button
            className={button}
            disabled={disabled}
            onClick={() => {
              if (plan.schedule.precision !== "day") return;
              void write({ kind: "schedule", changes: [{ id: plan.id, schedule: shiftSchedule(plan.schedule, today) }] });
            }}
          >推到今天</button>
        )}
        {canQuickShift && (
          <button
            className={button}
            disabled={disabled}
            onClick={() => {
              if (plan.schedule.precision !== "day") return;
              void write({ kind: "schedule", changes: [{ id: plan.id, schedule: shiftSchedule(plan.schedule, tomorrow) }] });
            }}
          >推到明天</button>
        )}
        {canReschedule && (
          <button
            className={button}
            disabled={disabled}
            onClick={openCalendar}
          >改期…</button>
        )}
        {!simple && !plan.inPool && derived && (
          <button
            className={button}
            disabled={disabled}
            onClick={() => {
              if (window.confirm(plan.state === "done" ? "重新打开整支任务？已完成的末级任务将恢复待办，相关完成贡献将移除。" : "批量完成下面的未完成末级任务。确定继续？"))
                void write({ kind: plan.state === "done" ? "reopenBranch" : "completeBranch", id: plan.id });
            }}
          >{plan.state === "done" ? "重新打开整支" : "批量完成整支"}</button>
        )}
        {!simple && !plan.inPool && plan.fromPool && plan.parentId === null && !hasChildren && (
          <button className={button} disabled={disabled} onClick={() => void write({ kind: "unclaim", id: plan.id })}>放回池里</button>
        )}
        {!plan.inPool && plan.schedule.precision !== "none" && <button
          className={button} disabled={disabled}
          onClick={() => {
            if (window.confirm("取消整个计划的排期？所有日期安排将移除，计划保留在任务书「未排期」。"))
              void write({ kind: "schedule", changes: [{ id: plan.id, schedule: { precision: "none" } }] });
          }}>取消排期</button>}
        <button className={`${button} text-red-600${hasChildren ? " opacity-50" : ""}`} disabled={disabled || hasChildren}
          onClick={() => {
            if (window.confirm(`删除「${plan.title}」？删除后不可恢复。${remote || plan.origin === "apple" ? "苹果端对应事项也将删除。" : ""}`)) void write({ kind: "remove", id: plan.id });
          }}>删除计划</button>
        {hasChildren && <p className="text-xs text-[var(--muted-foreground)]">包含子计划，不能删除。请先逐条处理子计划，不会连带删除。</p>}
        {onReroll && <button className={button} disabled={disabled} onClick={() => { setOpen(false); onReroll(); }}>换一个</button>}
          </>
        )}
      </div>
  );
  return (
    <details
      open={open}
      className="relative shrink-0"
      onKeyDown={(e) => {
        if (e.key === "Escape" && open && !pending) { e.preventDefault(); e.stopPropagation(); setOpen(false); trigger.current?.focus({ preventScroll: true }); }
      }}
    >
      <summary
        ref={trigger}
        role="button"
        aria-label="更多操作"
        aria-expanded={open}
        aria-controls={menuId}
        aria-disabled={pending}
        title={`${plan.title} 更多操作`}
        className={`relative z-20 flex cursor-pointer list-none items-center justify-center rounded-lg [&::-webkit-details-marker]:hidden ${compact === "row" && !open ? "md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100 md:focus-within:opacity-100" : ""} ${compact ? "min-h-7 min-w-7 p-1 text-[10px]" : "min-h-10 min-w-10 p-2 text-xs"}`}
        onClick={(e) => {
          e.preventDefault();
          if (!pending) {
            const next = !open;
            if (next) setPortalHost(e.currentTarget.closest("dialog"));
            setOpen(next);
            // 每次打开都从操作列表开始；日历弹层的状态不带到下一次。
            if (next) { setView("actions"); setError(""); }
          }
        }}
      >
        ...
      </summary>
      {open && !inline ? createPortal(<>
        <button
          aria-label="关闭更多操作"
          tabIndex={-1}
          className="fixed inset-0 z-50 cursor-default"
          disabled={pending}
          onClick={() => { setOpen(false); trigger.current?.focus({ preventScroll: true }); }}
        />
        {actions}
      </>, portalHost ?? document.body) : actions}
    </details>
  );
}
