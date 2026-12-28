"use client";
import { createEntityId } from "@/lib/identity";

import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import Link from "next/link";
import { useRouter, useSearchParams, usePathname } from "next/navigation";
import useSWR, { useSWRConfig } from "swr";
import dayjs from "dayjs";
import { useGoals, type GoalItem } from "@/lib/hooks/useGoals";
import { refreshTaskbook } from "@/lib/hooks/refreshTaskbook";
import { useTaskbook } from "@/lib/hooks/useTaskbook";
import { useHabits } from "@/lib/hooks/useHabits";
import type { EventItem } from "@/lib/hooks/useEvents";
import type { GoalDetail } from "@/lib/goals/detail";
import { parseMetricSource } from "@/lib/goals/metric-source";
import type { QuantityDefinition } from "@/lib/quantities/definitions";
import type {
  NavigationOrder,
  TaskbookCommand,
  TaskPlan,
} from "@/lib/taskbook/types";
import { isOverduePlan } from "@/lib/taskbook/overdue";
import { branchProgress } from "@/lib/taskbook/tree";
import {
  contextHref,
  readContext,
  shiftSchedule,
  type TaskbookContext,
} from "@/lib/taskbook/context";
import GoalFormDialog from "@/components/goals/GoalFormDialog";
import GoalSourceLabel from "@/components/goals/GoalSourceLabel";
import IconChip from "@/components/ui/IconChip";
import GoalJournal from "@/components/goals/GoalJournal";
import { eligibleTaskContributions } from "@/lib/taskbook/contribution-projection";
import type { GoalJournalData, JournalSeries } from "@/lib/goals/journal";
import SourceRecords from "./SourceRecords";
import EventDialog from "@/components/events/EventDialog";
import OngoingEvents from "@/components/events/OngoingEvents";
import HabitsWorkspace from "@/components/habits/HabitsWorkspace";
import GoalRail, { uncategorized } from "./GoalRail";
import GoalContextMenu from "./GoalContextMenu";
import ExecutionPanel from "./ExecutionPanel";
import ClaimForm from "./ClaimForm";
import PlanDialog from "./PlanDialog";
import RelatedHabits from "./RelatedHabits";
import PlanMenu from "./PlanMenu";
import GoalTaskTree, { type TreeDrop } from "./GoalTaskTree";
import DaySheet from "./DaySheet";
import PeriodSummary from "./PeriodSummary";
import { resolveTint } from "@/components/ui/tints";
import { periodSummary } from "@/lib/taskbook/summary";
import { modeFromPathname, modePath } from "@/lib/mode";
import { archiveGoal, goalDetailEndpoint } from "@/lib/goals/client-actions";
import CollectionHeader, { CollectionSearch, collectionAction } from "@/components/ui/CollectionHeader";

const button =
  "min-h-10 rounded-xl border border-[var(--border)] px-3 py-2 text-xs hover:bg-[var(--muted)] focus-visible:outline-2 focus-visible:outline-[var(--primary)]";
const tool =
  "min-h-8 rounded-lg border border-[var(--border)] px-2.5 py-1 text-xs hover:bg-[var(--muted)] focus-visible:outline-2 focus-visible:outline-[var(--primary)]";
const panel = "rounded-2xl border border-[var(--border)] bg-[var(--card)] p-3";
async function fetchDetail(url: string): Promise<GoalDetail> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`目标详情加载失败: ${response.status}`);
  return response.json();
}

export default function TaskbookWorkspace() {
  const today = dayjs().format("YYYY-MM-DD");
  const search = useSearchParams();
  const router = useRouter();
  const context = readContext(search, today);
  const weekStart = dayjs(context.date).subtract((dayjs(context.date).day() + 6) % 7, "day");
  const journalFrom = context.exec === "month" ? `${context.month}-01` : context.exec === "week" ? weekStart.format("YYYY-MM-DD") : context.date;
  const journalTo = context.exec === "month" ? dayjs(`${context.month}-01`).endOf("month").format("YYYY-MM-DD") : context.exec === "week" ? weekStart.add(6, "day").format("YYYY-MM-DD") : context.date;
  /** 当前域由地址决定(work-life-parity D3):work 侧无习惯/数量/事件/日记。 */
  const mode = modeFromPathname(usePathname());
  const isWork = mode === "work";
  const taskbook = useTaskbook(mode);
  const goalsHook = useGoals(mode);
  const habitsHook = useHabits(isWork ? null : today);
  /** 日页打卡区:被查看日期的习惯快照(date=today 时与 habitsHook 共享 SWR 缓存)。 */
  const dayHabits = useHabits(isWork ? null : context.date);
  const { mutate: globalMutate } = useSWRConfig();
  const workspace = isWork ? "goals" : context.workspace;
  const goals = goalsHook.goals.filter((g) => g.status !== "archived");
  const goalNames = Object.fromEntries(goalsHook.goals.map(goal => [goal.rel, goal.title]));
  const goalTints = Object.fromEntries(goalsHook.goals.map(goal => [goal.rel, goal.iconTint]));
  const goalTargets = Object.fromEntries(goalsHook.goals.map(goal => [goal.rel, { id: goal.rel, title: goal.title, iconTint: goal.iconTint }]));
  const order = taskbook.data?.document.order ?? { categories: [], goals: {} };
  const selected = goals.find((g) => g.rel === context.goal);
  const home = !selected;
  const effectiveContext = {
    ...context,
    goal: selected?.rel ?? "",
  };
  const activeContextHref = contextHref(effectiveContext, mode);
  const activeContextQuery = new URLSearchParams(effectiveContext).toString();
  const detailKey = selected ? goalDetailEndpoint(selected, mode) : null;
  const detail = useSWR<GoalDetail>(detailKey, fetchDetail);
  const sourceKey = `/api/goals/journal?goal=${encodeURIComponent(selected?.rel ?? "")}&limit=4&offset=0${selected ? "" : `&from=${journalFrom}&to=${journalTo}`}`;
  const sourceData = useSWR<GoalJournalData>(sourceKey, async (url: string) => {
    const response = await fetch(url, { cache: "no-store" });
    if (!response.ok) throw new Error("来源记录加载失败");
    return response.json();
  });
  const sourceRecords = sourceData.data?.sourceRecords ?? [];
  const [pendingTreePlans, setPendingTreePlans] = useState<TaskPlan[] | null>(null);
  const allPlans = pendingTreePlans ?? taskbook.data?.document.plans ?? [];
  const appleSynced = new Set(taskbook.data?.appleSynced ?? []);
  const appleEvents = new Set(taskbook.data?.appleEvents ?? []);
  const poolItems = allPlans.filter((p) => p.inPool);
  const plans = allPlans.filter((p) => !p.inPool);
  const scoped = selected
    ? plans.filter(
        (p) =>
          !p.goal?.disconnected &&
          p.goal?.rel === selected.rel &&
          (!detail.data || p.goal?.id === detail.data.goal.taskbookGoalId),
      )
    : plans;
  const [planDialog, setPlanDialog] = useState<{
    plan: TaskPlan;
    create: boolean;
  } | null>(null);
  const [planQuery, setPlanQuery] = useState("");
  const planKeyword = planQuery.trim().toLocaleLowerCase();
  const matchingPlans = planKeyword ? plans.filter(plan => plan.title.toLocaleLowerCase().includes(planKeyword)) : [];
  const [sheetDate, setSheetDate] = useState<string | null>(null);
  const [selectedDate, setSelectedDate] = useState<string | undefined>(undefined);
  function pickDate(date: string) { setSelectedDate(date); setSheetDate(date); }
  const [goalDialog, setGoalDialog] = useState<"create" | { initial: GoalItem & { body: string }; confirmDeletion: boolean } | null>(null);
  const [goalContextMenu, setGoalContextMenu] = useState<{ goal: GoalItem; trigger: HTMLElement; x: number; y: number } | null>(null);
  const [goalActionError, setGoalActionError] = useState("");
  const [archivedGoalTitle, setArchivedGoalTitle] = useState("");
  const goalMenu = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    function dismissGoalMenu(event: MouseEvent) {
      const menu = goalMenu.current;
      if (!menu?.open || !(event.target instanceof Element)) return;
      if (event.target.closest("summary") === menu.querySelector("summary")) return;
      menu.open = false;
    }
    document.addEventListener("click", dismissGoalMenu, true);
    return () => document.removeEventListener("click", dismissGoalMenu, true);
  }, []);
  const [eventDialog, setEventDialog] = useState<{ event?: EventItem } | null>(null);
  const { data: quantityDefinitions } = useSWR<{ quantities: QuantityDefinition[] }>(
    isWork ? null : "/api/quantities/definitions",
    async (url: string) => {
      const response = await fetch(url);
      if (!response.ok) throw new Error("数量定义读取失败");
      return response.json();
    },
  );
  const [initialCategory, setInitialCategory] = useState("");
  const [sortMode, setSortMode] = useState(false);
  const [railOpen, setRailOpen] = useState(false);
  const railToggle = useRef<HTMLButtonElement>(null);
  const [busy, setBusy] = useState(false);
  const [pendingPlanId, setPendingPlanId] = useState<string | null>(null);
  const lock = useRef(false);
  const lastWriteError = useRef<Error | null>(null);
  const [error, setError] = useState("");
  const [unscheduled, setUnscheduled] = useState(false);
  const [undo, setUndo] = useState<{ command: TaskbookCommand; expectedEtag: string } | null>(null);
  const [retry, setRetry] = useState<{
    command: TaskbookCommand;
    inverse?: TaskbookCommand;
    expectedEtag?: string;
  } | null>(null);
  const [batchDate, setBatchDate] = useState(today);
  const [claimPoolId, setClaimPoolId] = useState<string | null>(null);
  const [locateId, setLocateId] = useState<string | null>(null);
  useEffect(() => {
    if (!locateId) return;
    const row = Array.from(document.querySelectorAll<HTMLElement>("[data-plan-id]")).find(el => el.dataset.planId === locateId);
    if (!row) return;
    let ancestor = row.parentElement;
    while (ancestor) {
      if (ancestor instanceof HTMLDetailsElement) ancestor.open = true;
      ancestor = ancestor.parentElement;
    }
    row.scrollIntoView({ block: "center" });
    row.focus({ preventScroll: true });
    // Consume the locate request only after the matching DOM row is focused.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLocateId(null);
  }, [locateId, selected?.rel, scoped.length]);

  function ancestry(plan: TaskPlan, inline = false) {
    const ancestors: TaskPlan[] = [];
    const seen = new Set([plan.id]);
    let parent = allPlans.find(p => p.id === plan.parentId);
    while (parent && !seen.has(parent.id)) {
      ancestors.unshift(parent); seen.add(parent.id);
      parent = allPlans.find(p => p.id === parent?.parentId);
    }
    const goal = !plan.goal?.disconnected ? goals.find(g => g.rel === plan.goal?.rel && (!plan.goal?.id || g.taskbookGoalId === plan.goal.id)) : undefined;
    const tint = resolveTint(goal?.iconTint);
    if (!goal && !ancestors.length) return inline && !plan.origin ? <span className="rounded bg-[var(--muted)] px-1 text-[10px] text-[var(--muted-foreground)]">临时任务</span> : null;
    return <nav aria-label={`${plan.title || "新计划"} 层级`} className="flex min-w-0 flex-wrap items-center gap-1 text-[11px] text-[var(--muted-foreground)]">
      {goal && <button type="button" data-goal-tag={goal.rel} style={{ color: tint.fg, background: tint.bg }} className="min-h-5 rounded px-1 text-left text-[10px] hover:underline" onClick={() => { setPlanDialog(null); navigate({ goal: goal.rel, parent: "" }); }}>{goal.title}</button>}
      {(inline ? (!selected || sheetDate ? ancestors.slice(-1) : []) : ancestors).map(parent => <button type="button" key={parent.id} aria-label={`定位 ${parent.title}`} title={ancestors.map(p => p.title).join(" / ")} className="max-w-full truncate text-left hover:underline" onClick={() => {
        if (!goal) {
          setLocateId(null);
          setPlanDialog({ plan: parent, create: false });
          return;
        }
        setPlanDialog(null);
        navigate({ goal: goal.rel, parent: "" });
        setLocateId(parent.id);
      }}>{inline ? "属于：" : " / "}{parent.title}</button>)}
    </nav>;
  }

  useEffect(() => {
    if (taskbook.isLoading || goalsHook.isLoading) return;
    try {
      const saved = sessionStorage.getItem("taskbook:return-scroll");
      if (!saved) return;
      const position = JSON.parse(saved) as { href: string; y: number };
      if (
        position.href !== activeContextHref ||
        !Number.isFinite(position.y)
      )
        return;
      const frame = requestAnimationFrame(() => {
        window.scrollTo(0, position.y);
        sessionStorage.removeItem("taskbook:return-scroll");
      });
      return () => cancelAnimationFrame(frame);
    } catch {
      /* Optional browsing memory. */
    }
  }, [activeContextHref, taskbook.isLoading, goalsHook.isLoading]);

  useEffect(() => {
    // 浏览记忆按域分开:进 work 任务书不应被生活侧的记忆拽回 /taskbook
    const key = `taskbook:browse:${mode}`;
    try {
      const saved = sessionStorage.getItem(key);
      if (!search.toString() && saved)
        router.replace(
          contextHref(readContext(new URLSearchParams(saved), today), mode),
          { scroll: false },
        );
      else
        sessionStorage.setItem(key, activeContextQuery);
    } catch {
      /* Browsing memory is optional; vault remains authoritative. */
    }
  }, [search, router, today, mode, activeContextQuery]);

  function navigate(patch: Partial<TaskbookContext>) {
    setSheetDate(null);
    if (patch.date !== undefined || patch.month !== undefined) setSelectedDate(undefined);
    router.replace(contextHref({ ...effectiveContext, ...patch }, mode), {
      scroll: false,
    });
  }
  function selectGoal(goal: string) {
    navigate({ goal: goal === effectiveContext.goal ? "" : goal, parent: "" });
    setRailOpen(false);
    if (railToggle.current?.getClientRects().length) railToggle.current.focus();
  }
  function navigateGlobal(patch: Partial<TaskbookContext>) {
    navigate({ ...patch, workspace: "goals", goal: "", parent: "",
      ...(patch.date ? { month: patch.date.slice(0, 7) } : {}) });
  }

  function openGoalContextMenu(event: ReactMouseEvent<HTMLElement>, goal: GoalItem) {
    event.preventDefault();
    if (lock.current || ("pointerType" in event.nativeEvent && event.nativeEvent.pointerType === "touch")) return;
    const trigger = event.currentTarget;
    const bounds = trigger.getBoundingClientRect();
    const keyboard = event.clientX === 0 && event.clientY === 0;
    setGoalContextMenu({ goal, trigger, x: keyboard ? bounds.left : event.clientX, y: keyboard ? bounds.bottom : event.clientY });
  }

  function clearRemovedGoalSelection(goal: GoalItem) {
    const current = readContext(new URLSearchParams(window.location.search), today);
    if (current.goal === goal.rel) router.replace(contextHref({ ...current, goal: "", parent: "" }, mode), { scroll: false });
  }

  async function openGoalEditor(goal: GoalItem, confirmDeletion = false) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setGoalActionError("");
    try {
      const current = goal.rel === selected?.rel && !detail.error ? detail.data : undefined;
      const { goal: stored } = current ?? await fetchDetail(goalDetailEndpoint(goal, mode));
      if (stored.rel !== goal.rel) throw new Error("目标已变更，请刷新后重试");
      setGoalDialog({ initial: { ...goal, ...stored, progress: goal.progress }, confirmDeletion });
    } catch (err) {
      setGoalActionError(err instanceof Error ? err.message : "目标详情加载失败");
    } finally {
      setBusy(false);
      lock.current = false;
    }
  }

  function didArchiveGoal(goal: GoalItem) {
    clearRemovedGoalSelection(goal);
    setArchivedGoalTitle(goal.title);
  }

  async function archiveWorkspaceGoal(goal: GoalItem) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setGoalActionError("");
    setArchivedGoalTitle("");
    try {
      await archiveGoal(goal, mode, globalMutate);
      didArchiveGoal(goal);
      await refreshTaskbook(globalMutate, () => router.refresh());
    } catch (err) {
      setGoalActionError(err instanceof Error ? err.message : "归档失败");
    } finally {
      setBusy(false);
      lock.current = false;
    }
  }

  async function write(
    command: TaskbookCommand,
    inverse?: TaskbookCommand,
    expectedEtag?: string,
  ): Promise<boolean> {
    if (lock.current) return false;
    lock.current = true;
    lastWriteError.current = null;
    setBusy(true);
    setPendingPlanId(command.kind === "state" ? command.id : null);
    setError("");
    try {
      const snapshot = await taskbook.mutate(command, expectedEtag);
      setUndo(inverse ? { command: inverse, expectedEtag: snapshot.etag } : null);
      setRetry(null);
      setUnscheduled(command.kind === "schedule" && command.changes.some(c => c.schedule.precision === "none"));
      void detail.mutate().catch(() => {});
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存失败，未丢弃当前内容");
      const status = (err as { status?: number }).status;
      setRetry(status && status >= 400 && status < 500 ? null : { command, expectedEtag, ...(inverse ? { inverse } : {}) });
      lastWriteError.current = err instanceof Error ? err : new Error("保存失败，当前内容已保留");
      return false;
    } finally {
      lock.current = false;
      setBusy(false);
      setPendingPlanId(null);
    }
  }
  function saveOrder(next: NavigationOrder) {
    void write({ kind: "order", order: next }, { kind: "order", order });
  }
  /** 目标树拖拽：before/after 平级排序，into 变子计划；一次性提交整棵 plans 数组。 */
  async function movePlanInTree({ dragId, targetId, zone }: TreeDrop) {
    const before = allPlans;
    const dragged = before.find(p => p.id === dragId);
    const target = before.find(p => p.id === targetId);
    if (!dragged || !target) return;
    // 拖动的子树整体搬迁，保持相对顺序。
    const subtreeIds = new Set<string>([dragId]);
    let grew = true;
    while (grew) {
      grew = false;
      for (const p of before)
        if (p.parentId && subtreeIds.has(p.parentId) && !subtreeIds.has(p.id)) {
          subtreeIds.add(p.id);
          grew = true;
        }
    }
    const remaining = before.filter(p => !subtreeIds.has(p.id));
    const subtree = before.filter(p => subtreeIds.has(p.id));
    const movedRoot: TaskPlan = {
      ...dragged,
      parentId: zone === "into" ? targetId : target.parentId,
    };
    // 目标整个后代块的末尾（into/after 共用：目标子树之后）
    const descendantsEnd = (arr: TaskPlan[], rootIndex: number, rootId: string) => {
      let last = rootIndex;
      for (let i = rootIndex + 1; i < arr.length; i++) {
        let cur: TaskPlan | undefined = arr[i];
        const seen = new Set<string>();
        while (cur?.parentId && !seen.has(cur.id)) {
          seen.add(cur.id);
          if (cur.parentId === rootId) { last = i; break; }
          cur = arr.find(p => p.id === cur!.parentId);
        }
      }
      return last;
    };
    const insertAt = (() => {
      const targetIndex = remaining.findIndex(p => p.id === targetId);
      if (zone === "before") return targetIndex;
      return descendantsEnd(remaining, targetIndex, targetId) + 1;
    })();
    const next = [
      ...remaining.slice(0, insertAt),
      movedRoot,
      ...subtree.filter(p => p.id !== dragId),
      ...remaining.slice(insertAt),
    ];
    setPendingTreePlans(next);
    try {
      await write({ kind: "reorder", plans: next }, { kind: "reorder", plans: [...before] });
    } finally {
      // Success keeps the refreshed order; failure reveals the previous order.
      setPendingTreePlans(null);
    }
  }
  async function toggleAppleSync(plan: TaskPlan) {
    if (!appleSynced.has(plan.id)) return;
    if (
      !window.confirm("取消与苹果日历的同步?远程对应事件将删除,本地事项保留。")
    )
      return;
    const res = await fetch("/api/caldav", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "unlinkItem", planId: plan.id }),
    });
    if (!res.ok) {
      const body = (await res.json().catch(() => null)) as { error?: string } | null;
      setError(body?.error ?? "苹果同步操作失败,请稍后再试。");
    }
    await taskbook.refresh();
  }
  function createPlan(parentId: string | null = null, date = sheetDate || selectedDate || today) {
    if (selected && (!detail.data || detail.error)) return;
    setPlanDialog({
      create: true,
      plan: {
        id: createEntityId("t"),
        goal: parentId ? allPlans.find(p => p.id === parentId)?.goal ?? null : selected && detail.data ? {
          rel: selected.rel,
          ...(detail.data.goal.taskbookGoalId
            ? { id: detail.data.goal.taskbookGoalId }
            : {}),
        } : null,
        parentId,
        title: "",
        notes: "",
        schedule: { precision: "day", start: date, end: date },
        state: "todo",
      },
    });
  }
  function quickAddPool(title: string) {
    void write({
      kind: "create",
      plan: {
        id: createEntityId("t"),
        goal: null,
        parentId: null,
        title,
        notes: "",
        schedule: { precision: "none" },
        state: "todo",
        origin: "quick",
        ddl: false,
        inPool: true,
      },
    });
  }
  async function claimPlan(id: string, schedule: TaskPlan["schedule"], goalRel: string | null) {
    const goal = goalRel ? goals.find((g) => g.rel === goalRel) : undefined;
    return write({
      kind: "claim",
      id,
      schedule,
      goal: goalRel
        ? {
            rel: goalRel,
            ...(goal?.taskbookGoalId ? { id: goal.taskbookGoalId } : {}),
          }
        : null,
    });
  }
  function reschedule(items: TaskPlan[], date: string) {
    items = items.filter(p => p.state === "todo" && p.schedule.precision === "day");
    if (!items.length) return;
    void write(
      {
        kind: "schedule",
        changes: items.map((p) => ({
          id: p.id,
          schedule: shiftSchedule(p.schedule, date),
        })),
      },
      {
        kind: "schedule",
        changes: items.map((p) => ({ id: p.id, schedule: p.schedule })),
      },
    );
  }
  const href = (name: string) =>
    `/habits/${encodeURIComponent(name)}?returnTo=${encodeURIComponent(contextHref(effectiveContext, mode))}`;
  const isOverdue = (p: TaskPlan) => isOverduePlan(p, today, appleEvents);
  const overdue = scoped.filter(isOverdue);
  const overdueHome = plans.filter(isOverdue);
  const goalPool = selected
    ? poolItems.filter(
        (p) => p.goal && !p.goal.disconnected && p.goal.rel === selected.rel,
      )
    : [];
  const selectedSource = selected?.metric?.source
    ? parseMetricSource(selected.metric.source)
    : undefined;
  const ordinaryGoal = !selectedSource || ["plans", "event", "quantity"].includes(selectedSource.kind);
  function quantityUnit(source?: string) {
    if (!source) return "";
    const parsed = parseMetricSource(source);
    if (parsed.kind !== "quantity") return "";
    const units = parsed.terms.map(term => quantityDefinitions?.quantities.find(q => q.id === term.name)?.unit);
    return units.length && units.every(unit => unit && unit === units[0]) ? units[0]! : "单位未知";
  }
  const overviewUnit = selectedSource?.kind === "quantity" ? quantityUnit(selected?.metric?.source) : selectedSource?.kind === "event" ? "次" : "项";
  const quantityUnits = Object.fromEntries(goals.map(goal => [goal.rel, quantityUnit(goal.metric?.source)]));
  const taskSeries: JournalSeries | undefined = selected && selectedSource?.kind === "quantity" && selectedSource.terms.length === 1 ? {
    goalRel: selected.rel,
    name: "实际数量（任务）",
    unit: quantityDefinitions?.quantities.find(q => q.id === selectedSource.terms[0].name)?.unit ?? "",
    points: eligibleTaskContributions(allPlans, appleEvents)
      .filter(c => !c.goal.disconnected && c.goal.rel === selected.rel && c.goal.id === (detail.data?.goal.taskbookGoalId ?? selected.taskbookGoalId) && c.source === selected.metric?.source)
      .map(c => ({ date: c.date, value: c.value, source: c.id, start: 0, text: c.note })),
  } : undefined;
  const globalTaskSeries: JournalSeries[] = goals.flatMap(goal => {
    const metric = parseMetricSource(goal.metric?.source ?? "");
    if (metric.kind !== "quantity" || metric.terms.length !== 1) return [];
    return [{ goalRel: goal.rel, name: `${goal.title} · 实际数量（任务）`, unit: quantityUnit(goal.metric?.source),
      points: eligibleTaskContributions(allPlans, appleEvents)
        .filter(c => !c.goal.disconnected && c.goal.rel === goal.rel && c.goal.id === goal.taskbookGoalId && c.source === goal.metric?.source && c.date >= journalFrom && c.date <= journalTo)
        .map(c => ({ date: c.date, value: c.value, source: c.id, start: 0, text: c.note })) }];
  });
  const selectedSourceTerms =
    selectedSource &&
    (selectedSource.kind === "habit" || selectedSource.kind === "quantity")
      ? selectedSource
      : undefined;
  // 相关习惯 = 主指标 habit 项 ∪ 贡献来源里的 habit 项 ∪ quantity 反查(h.quantity 命中 quantity 项)
  const selectedHabitSources = (selected?.sources ?? [])
    .map((s) => parseMetricSource(s))
    .flatMap((p) => (p.kind === "habit" ? p.terms.map((t) => t.name) : []));
  const relevantHabits = habitsHook.habits.filter(
    (h) =>
      selected &&
      (selectedHabitSources.includes(h.id) ||
        (selectedSourceTerms?.kind === "habit" &&
          selectedSourceTerms.terms.some((t) => t.name === h.id)) ||
        (h.quantity &&
          selectedSourceTerms?.kind === "quantity" &&
          selectedSourceTerms.terms.some((t) => t.name === h.quantity))),
  );

  function planRow(plan: TaskPlan, compact: boolean | "cell" | "row" = false) {
    const quantity = plan.parentId === null && plan.contribution?.source.startsWith("quantity:") && !plan.importedEvent && !appleEvents.has(plan.id);
    const savedAmount = plan.amount;
    const validAmount = savedAmount !== undefined && Number.isFinite(savedAmount) && savedAmount >= 0;
    const amountControl = quantity && (
      <span
        aria-label={`${plan.title} 数量`}
        className="shrink-0 whitespace-nowrap text-[11px] text-emerald-700"
      >{validAmount ? `${savedAmount} ${quantityUnit(plan.contribution?.source)}` : "未填数量"}</span>
    );
    const children = allPlans.filter(
      (p) => p.parentId === plan.id,
    );
    const derived = children.length > 0;
    const progress = derived ? branchProgress(allPlans, plan.id, appleEvents) : null;
    const progressLabel = progress ? `末级完成 ${progress.current} / ${progress.target}` : "";
    const titleTarget = () => {
      if (selected || sheetDate) setPlanDialog({ plan, create: false });
      else if (plan.goal && !plan.goal.disconnected)
        navigate({
          goal: plan.goal.rel,
          parent: plan.id,
          mode: "decompose",
        });
      else setPlanDialog({ plan, create: false });
    };
    const sheetEvent = !!plan.importedEvent || appleEvents.has(plan.id);
    // 事件完成状态仅本地(服务端已放行 state),勾选框与其他任务一致。
    const checkbox = (
      <input
        aria-label={`${plan.title} 完成状态${derived ? "（由子计划汇总）" : ""}`}
        type="checkbox"
        checked={plan.state === "done"}
        aria-disabled={busy}
        aria-busy={pendingPlanId === plan.id}
        onClick={(event) => {
          // Block native toggling without repainting every checkbox as disabled.
          if (lock.current) event.preventDefault();
        }}
        onChange={() => {
          if (lock.current) return;
          if (derived) {
            if (window.confirm(plan.state === "done" ? "重新打开下面已完成的末级任务？对应贡献将移除。" : "同时完成下面未完成的末级任务？")) void write({ kind: plan.state === "done" ? "reopenBranch" : "completeBranch", id: plan.id });
            return;
          }
          if (quantity && plan.state !== "done" && !validAmount) {
            setError("请先输入有效的非负数量（可以为 0）");
            setPlanDialog({ plan, create: false });
            return;
          }
          void write({
            kind: "state",
            id: plan.id,
            state: plan.state === "done" ? "todo" : "done",
          });
        }}
        className={`${compact ? "size-3.5" : "mt-2 size-4"} shrink-0 accent-[var(--primary)] ${pendingPlanId === plan.id ? "opacity-60" : ""}`}
      />
    );
    const menu = (
      <PlanMenu
        plan={plan}
        derived={derived}
        hasChildren={allPlans.some(p => p.parentId === plan.id)}
        busy={busy}
        compact={compact}
        inline={!!sheetDate}
        remote={appleSynced.has(plan.id)}
        onWrite={(command) => write(command)}
        onEdit={(p) => setPlanDialog({ plan: p, create: false })}
      />
    );
    const syncToggle = !derived && appleSynced.has(plan.id) && (
      <button
        aria-label={`${plan.title} 苹果同步开关`}
        title="已与苹果日历同步,点击取消"
        className={`shrink-0 rounded-lg ${compact ? "p-1 text-[10px]" : "p-2 text-xs"} ${
          appleSynced.has(plan.id) ? "text-[var(--primary)]" : "text-[var(--muted-foreground)]"
        }`}
        onClick={() => void toggleAppleSync(plan)}
      >
        ⇄
      </button>
    );
    if (compact === "row") {
      return (
        <article
          key={plan.id}
          tabIndex={-1}
          data-plan-id={plan.id}
          draggable={
            !sheetEvent && !busy && plan.state === "todo" && plan.schedule.precision === "day"
          }
          onDragStart={(e) => {
            e.dataTransfer.setData("application/x-taskbook-plan", plan.id);
            e.dataTransfer.effectAllowed = "move";
          }}
          className="group min-w-0 px-2 py-1"
        >
          <div className="flex min-h-8 items-center gap-1.5">
            {checkbox}
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-0.5">
            {sheetEvent ? <span className="min-w-0 break-words text-xs">{plan.title}</span> : <button
              title={
                plan.title +
                (plan.origin === "apple" ? "（来自苹果）" : "") +
                (plan.fromPool ? "（来自冒险池）" : "")
              }
              className={`min-w-0 break-words text-left text-xs hover:text-[var(--primary)] ${plan.state === "done" ? "line-through opacity-60" : ""}`}
              onClick={titleTarget}
            >
              {plan.title}
            </button>}
            {amountControl}
            <span className="text-[11px] text-[var(--muted-foreground)]">
              {derived ? ` · 由子计划汇总 · ${progressLabel}` : ""}
              {plan.origin === "apple" && " · 来自苹果"}
              {plan.fromPool && " · 来自冒险池"}
            </span>
            {ancestry(plan, true)}
            {plan.notes !== "" && (
              <p className="line-clamp-2 min-w-0 basis-full whitespace-pre-wrap break-words text-left text-[11px] text-[var(--muted-foreground)]">
                {plan.notes}
              </p>
            )}
            </div>
            {!sheetEvent && <button type="button" aria-label={`编辑 ${plan.title} 日期`} title={plan.schedule.precision === "none" ? "未设日期" : `${plan.schedule.start} / ${plan.schedule.end}`} onClick={() => setPlanDialog({ plan, create: false })} className="min-h-[26px] max-w-[58px] shrink-0 rounded px-1 text-[10px] text-[var(--muted-foreground)] md:max-w-none">
              {plan.schedule.precision === "none" ? "未设日期" : dayjs(plan.schedule.start).format(plan.schedule.precision === "month" ? "YYYY/M" : "M/D") + (plan.schedule.end === plan.schedule.start ? "" : `–${dayjs(plan.schedule.end).format(plan.schedule.precision === "month" ? "YYYY/M" : "M/D")}`)}
            </button>}
            {!sheetEvent && syncToggle}
            {!sheetEvent && <button className="px-1 text-xs text-[var(--primary)]" aria-label={`${plan.title} 添加子计划`} disabled={busy || (!!selected && (!detail.data || !!detail.error))} onClick={() => createPlan(plan.id)}>＋</button>}
            {!sheetEvent && menu}
          </div>
        </article>
      );
    }
    if (compact) {
      const cell = compact === "cell";
      return (
        <article
          key={plan.id}
          tabIndex={-1}
          data-plan-id={plan.id}
          draggable={!busy && plan.state === "todo" && plan.schedule.precision === "day"}
          onDragStart={(e) => {
            e.dataTransfer.setData("application/x-taskbook-plan", plan.id);
            e.dataTransfer.effectAllowed = "move";
          }}
          className="min-w-0 px-1.5 py-1"
        >
          <div className="flex items-center gap-1.5">
            {checkbox}
            <button
              title={
                plan.title +
                (plan.origin === "apple" ? "（来自苹果）" : "") +
                (plan.fromPool ? "（来自冒险池）" : "")
              }
              className={`min-w-0 flex-1 truncate text-left hover:text-[var(--primary)] ${cell ? "text-[10px]" : "text-xs"} ${plan.state === "done" ? "line-through opacity-60" : ""}`}
              onClick={titleTarget}
            >
              {plan.title}
            </button>
            {amountControl}
            {!cell && syncToggle}
            {!cell && menu}
          </div>
          {progress && <p className="text-[10px] text-[var(--muted-foreground)]">{progressLabel}</p>}
          {ancestry(plan)}
        </article>
      );
    }
    return (
      <article
        key={plan.id}
        tabIndex={-1}
        data-plan-id={plan.id}
        draggable={!busy && plan.state === "todo" && plan.schedule.precision === "day"}
        onDragStart={(e) => {
          e.dataTransfer.setData("application/x-taskbook-plan", plan.id);
          e.dataTransfer.effectAllowed = "move";
        }}
        className="min-w-0 px-3 py-1.5"
      >
        <div className="flex items-start gap-2">
          {checkbox}
          <div className="min-w-0 flex-1">
            <button
              className="min-h-9 w-full break-words text-left text-sm font-medium hover:text-[var(--primary)]"
              onClick={titleTarget}
            >
              {plan.title}
            </button>
            {plan.notes !== "" && (
              <p className="whitespace-pre-wrap break-words text-xs text-[var(--muted-foreground)]">
                {plan.notes}
              </p>
            )}
            {amountControl}
            <p className="text-[11px] text-[var(--muted-foreground)]">
              {plan.schedule.precision === "none"
                ? "未排期"
                : `${plan.schedule.start} / ${plan.schedule.end}`}
              {derived ? ` · 由子计划汇总 · ${progressLabel}` : ""}
              {plan.origin === "apple" && " · 来自苹果"}
              {plan.fromPool && " · 来自冒险池"}
            </p>
          </div>
          {syncToggle}
          {menu}
        </div>
        {ancestry(plan)}
      </article>
    );
  }

  function planDragPreview(plan: TaskPlan) {
    const goal = plan.goal && !plan.goal.disconnected ? goalTargets[plan.goal.rel] : undefined;
    const tint = goal ? resolveTint(goal.iconTint) : null;
    return (
      <>
        <span aria-hidden="true" className={`size-3.5 shrink-0 rounded-[4px] border ${plan.state === "done" ? "border-[var(--primary)] bg-[var(--primary)]" : "border-[var(--muted-foreground)]"}`} />
        <span className={`min-w-0 flex-1 truncate ${plan.state === "done" ? "line-through opacity-60" : ""}`}>{plan.title}</span>
        <span
          className="max-w-28 shrink-0 truncate rounded-md px-1.5 py-0.5 text-[10px]"
          style={tint ? { color: tint.fg, background: tint.bg } : { color: "var(--muted-foreground)", background: "var(--muted)" }}
        >{goal?.title ?? "临时任务"}</span>
      </>
    );
  }

  return (
    <div
      className="w-full space-y-3 md:space-y-5"
      onClickCapture={(event) => {
        const link = (event.target as HTMLElement).closest("a");
        if (link?.getAttribute("href")?.startsWith("/habits/")) {
          try {
            sessionStorage.setItem(
              "taskbook:return-scroll",
              JSON.stringify({
                href: contextHref(effectiveContext, mode),
                y: window.scrollY,
              }),
            );
          } catch {
            /* Optional browsing memory. */
          }
        }
      }}
    >
      <CollectionHeader title="任务书" />
      {workspace === "goals" && <div className="flex"><CollectionSearch label="搜索任务" value={planQuery} onChange={setPlanQuery} /></div>}
      {workspace === "goals" && planKeyword && !taskbook.isLoading && !taskbook.error && (
        <section aria-label="任务搜索结果" className={panel}>
          {matchingPlans.length === 0 ? <p className="text-xs text-[var(--muted-foreground)]">没有匹配的任务。</p> : <ul className="max-h-60 divide-y divide-[var(--border)] overflow-y-auto">
            {matchingPlans.map(plan => <li key={plan.id} className="flex items-center justify-between gap-2 py-2 text-xs">
              <div className="min-w-0">
                <p className="break-words font-semibold">{plan.title}</p>
                <p className="text-[var(--muted-foreground)]">{plan.schedule.precision === "none" ? "未排期" : plan.schedule.start} · {plan.state === "done" ? "已完成" : "待办"}</p>
              </div>
              {!plan.importedEvent && <button type="button" aria-label={`编辑 ${plan.title}`} disabled={busy} className={tool} onClick={() => setPlanDialog({ plan, create: false })}>编辑</button>}
            </li>)}
          </ul>}
        </section>
      )}
      {!isWork && (
      <nav
        aria-label="工作区"
        className="flex gap-2 border-b border-[var(--border)] pb-2 md:pb-3"
      >
        {(["goals", "habits"] as const).map((ws) => (
          <button
            key={ws}
            aria-pressed={workspace === ws}
            onClick={() => navigate({ workspace: ws })}
            className={`${button} max-md:rounded-lg max-md:py-1.5 ${workspace === ws ? "bg-[var(--muted)] font-semibold text-[var(--primary)]" : ""}`}
          >
            {ws === "goals" ? "目标与计划" : "习惯管理"}
          </button>
        ))}
      </nav>
      )}
      {goalActionError && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{goalActionError}</p>}
      {archivedGoalTitle && <p role="status" className="rounded-xl bg-[var(--muted)] px-4 py-2 text-xs">已归档「{archivedGoalTitle}」</p>}
      {error && (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-3 rounded-xl bg-red-50 p-3 text-sm text-red-700"
        >
          {error}
          {retry && (
            <button
              disabled={busy}
              className={button}
              onClick={() => void write(retry.command, retry.inverse, retry.expectedEtag)}
            >
              重试原操作
            </button>
          )}
          <button className={button} onClick={() => void taskbook.refresh()}>
            刷新数据
          </button>
        </div>
      )}
      {undo && (
        <div
          role="status"
          className="flex items-center justify-between rounded-xl bg-[var(--muted)] px-4 py-2 text-xs"
        >
          已保存，可撤销上次排序或改期
          <button
            className={button}
            disabled={busy}
            onClick={() => void write(undo.command, undefined, undo.expectedEtag)}
          >
            撤销
          </button>
        </div>
      )}
      {unscheduled && <p role="status" className="text-sm">已取消整个计划的排期，保留在 <Link className="underline" href={`${modePath(mode, "/taskbook")}?workspace=goals&exec=month&goal=&parent=#unscheduled`}>未排期</Link></p>}
  {workspace === "habits" ? (
        <HabitsWorkspace detailHref={href} />
      ) : (
        <div className="grid min-w-0 items-start gap-3.5 md:max-[1101px]:grid-cols-[210px_minmax(0,1fr)] min-[1101px]:grid-cols-[280px_minmax(0,1fr)] min-[1101px]:gap-5">
          <div className={`min-w-0 self-start ${context.rail === "pool" ? "md:sticky md:top-6" : ""}`}>
          <button
            ref={railToggle}
            type="button"
            aria-label="目标与冒险池"
            aria-expanded={railOpen}
            aria-controls="taskbook-goal-navigation"
            onClick={() => setRailOpen(open => !open)}
            className="flex min-h-11 w-full items-center gap-2 rounded-xl border border-[var(--border)] px-3 text-left text-xs md:hidden"
          >
            <span className="shrink-0 font-semibold">目标 / 冒险池</span>
            <span className="min-w-0 flex-1 truncate text-[var(--muted-foreground)]">{context.rail === "pool" ? `冒险池 · ${poolItems.length}` : selected?.title ?? "全局安排"}</span>
            <span aria-hidden="true">{railOpen ? "▴" : "▾"}</span>
          </button>
          <div id="taskbook-goal-navigation" className={`${railOpen ? "mt-2 block" : "hidden"} md:mt-0 md:block`}>
          <GoalRail
            rail={context.rail}
            returnTo={activeContextHref}
            onRail={(rail) => navigate({ rail })}
            goals={goals}
            order={order}
            selectedRel={selected?.rel}
            busy={busy}
            sortMode={sortMode}
            onToggleSort={() => setSortMode(!sortMode)}
            onSelectGoal={selectGoal}
            onGoalContextMenu={openGoalContextMenu}
            onSaveOrder={saveOrder}
            onMoveGoal={(rel, category) => {
              const goal = goals.find((g) => g.rel === rel);
              if (!goal || busy) return;
              void goalsHook.setCategory(goal, category).catch(() => {});
            }}
            onCreateGoal={(category) => {
              setInitialCategory(category);
              setGoalDialog("create");
            }}
            today={today}
            poolItems={poolItems}
            onQuickAdd={quickAddPool}
            onClaim={claimPlan}
            onEditPlan={(plan) => setPlanDialog({ plan, create: false })}
            onRemovePool={(id) => write({ kind: "remove", id })}
          />
          </div>
          </div>
          <section aria-label="任务安排" className={`min-w-0 ${selected ? "space-y-2" : "space-y-3"}`}>
            <nav aria-label="执行范围" className="sticky top-0 z-30 flex min-h-[57px] items-center gap-1 border-b border-[var(--border)] bg-[var(--background)] py-2">
              {([["today", "日"], ["week", "周"], ["month", "月"]] as const).map(([exec, label]) => (
                <button key={exec} className={`${tool} shrink-0 max-[359px]:px-2`} aria-pressed={!selected && context.exec === exec} onClick={() => navigateGlobal({ exec })}>{label}</button>
              ))}
              <input type="date" aria-label="选择日期" className={`${tool} w-[124px] min-w-0 bg-transparent max-[359px]:px-1.5`} value={context.date} onChange={event => { if (event.target.value) { navigateGlobal({ date: event.target.value }); setSelectedDate(event.target.value); } }} />
              <button aria-label="新增" className={`${collectionAction} ml-auto whitespace-nowrap`} disabled={busy || taskbook.isLoading || !!taskbook.error || goalsHook.isLoading || !!goalsHook.error || (!!selected && (!detail.data || !!detail.error))} onClick={() => createPlan(null, home && context.exec === "today" ? context.date : undefined)}>＋ 新增</button>
            </nav>
            {goalsHook.error || taskbook.error ? (
              <div role="alert" className={panel}>
                加载失败，未将数据当作空列表。
                <button
                  className={button}
                  onClick={() => {
                    void taskbook.refresh();
                    router.refresh();
                  }}
                >
                  重试
                </button>
              </div>
            ) : goalsHook.isLoading || taskbook.isLoading ? (
              <p role="status">加载中…</p>
            ) : home ? (
              <>
                {!isWork && (
                <OngoingEvents
                  today={today}
                  onEdit={(event) => setEventDialog({ event })}
                />
                )}
                <ExecutionPanel
                  eventTimes={taskbook.data?.eventTimes}
                  periodSummary={context.exec !== "today" && <PeriodSummary
                    view={context.exec}
                    goalNames={goalNames}
                    goalTints={goalTints}
                    summary={periodSummary(allPlans, { from: journalFrom, to: journalTo }, appleEvents, quantityDefinitions?.quantities)}
                    onPickDate={pickDate}
                  />}
                  exec={context.exec}
                  today={today}
                  month={context.month}
                  date={context.date}
                  selectedDate={selectedDate}
                  plans={plans}
                  overdue={overdueHome}
                  habits={isWork ? undefined : dayHabits.habits}
                  habitsError={!isWork && !!dayHabits.error}
                  busy={busy}
                  batchDate={batchDate}
                  onBatchDate={setBatchDate}
                  onTab={(exec) =>
                    navigateGlobal({ exec })
                  }
                  onNavigate={navigateGlobal}
                  onBackToDay={() =>
                    navigateGlobal({ exec: "today", date: today })
                  }
                  onPickDate={pickDate}
                  onCreateDate={(date) => createPlan(null, date)}
                  onReschedule={reschedule}
                  onManageHabits={() => navigate({ workspace: "habits" })}
                  onRecordEvent={() => setEventDialog({})}
                  renderPlan={(p, compact) => planRow(p, compact)}
                  detailHref={href}
                  dayJournalHref={isWork ? undefined : (d) => `/timeline?date=${d}`}
                  // Life 按目标分色；颜色键的出处是 goal.rel，由调用方给（面板本身不认识 goal）。
                  markerKey={(p) => p.goal?.rel}
                />
                {!isWork && (sourceRecords.length > 0 || sourceData.error) && <section aria-label="来源记录" className={panel}>
                  <h3 className="text-sm font-medium">来源记录 · {sourceRecords.length}</h3>
                  {sourceData.error ? <p role="alert" className="text-xs">来源记录加载失败<button className={tool} onClick={() => void sourceData.mutate()}>重试</button></p> : <SourceRecords records={sourceRecords} goalNames={goalNames} />}
                </section>}
                <section aria-label="全局记录">
                    <GoalJournal key={`global-journal:${mode}:${journalFrom}:${journalTo}`} domain={mode} from={journalFrom} to={journalTo} taskSeries={globalTaskSeries} presentation="taskbook" hideComposer goalTargets={goalTargets} onGoalNavigate={goal => navigate({ goal, parent: "" })} />
                </section>
              </>
            ) : (
              <>
                <section className={panel}>
                  <button
                    className="mb-2 block min-h-8 whitespace-nowrap text-xs text-[var(--muted-foreground)] hover:text-[var(--primary)]"
                    onClick={() => navigateGlobal({})}
                  >
                    ← 返回全局安排
                  </button>
                  <header className="flex flex-wrap items-center gap-x-3 gap-y-2">
                    <h2 tabIndex={-1} onContextMenu={event => openGoalContextMenu(event, selected)} className="flex min-w-0 max-w-full flex-1 items-start gap-2 text-xl font-semibold">
                      <IconChip name={selected.icon ?? "target"} tint={selected.iconTint} size={30} />
                      <span className="min-w-0 [overflow-wrap:anywhere]">
                        {selected.title}
                        <span className="ml-2 inline-block whitespace-nowrap rounded-full border border-[var(--border)] px-2 py-0.5 align-middle text-[10px] font-normal text-[var(--muted-foreground)]">
                          {selected.mode === "direction" ? "方向" : "严格"}
                        </span>
                      </span>
                    </h2>
                    <button
                      className="inline-flex h-7 items-center justify-center rounded-lg border border-[var(--border)] px-2.5 text-center text-xs hover:bg-[var(--muted)] focus-visible:outline-2 focus-visible:outline-[var(--primary)]"
                      disabled={busy || !detail.data || !!detail.error}
                      onClick={() => void openGoalEditor(selected)}
                    >
                      编辑目标
                    </button>
                    <details ref={goalMenu} className="relative">
                      <summary
                        aria-label="目标更多操作"
                        className="flex h-7 w-7 cursor-pointer list-none items-center justify-center rounded-lg border border-[var(--border)] text-center text-xs hover:bg-[var(--muted)] focus-visible:outline-2 focus-visible:outline-[var(--primary)]"
                      >
                        ⋯
                      </summary>
                      <div className="absolute right-0 z-20 mt-1 grid w-28 gap-1 rounded-xl border border-[var(--border)] bg-[var(--card)] p-2 shadow-lg">
                        <button
                          className={`${tool} flex items-center justify-center text-center`}
                          disabled={busy || !detail.data || !!detail.error}
                          onClick={() => createPlan()}
                        >
                          新建计划
                        </button>
                        <button type="button" className={`${tool} flex items-center justify-center text-center`} disabled={busy}
                          onClick={() => void archiveWorkspaceGoal(selected)}>
                          归档目标
                        </button>
                        <Link
                          className={`${tool} flex items-center justify-center text-center`}
                          href={modePath(mode, `/goals/${encodeURIComponent(selected.title)}?year=${selected.year}`)}
                        >
                          查看全部
                        </Link>
                      </div>
                    </details>
                  </header>
                  <p className="mt-2 text-xs text-[var(--muted-foreground)]">
                    {selected.start ?? `${selected.year}-01-01`} /{" "}
                    {selected.end ?? `${selected.year}-12-31`} ·{" "}
                    {selected.status}
                  </p>
                  <div className="mt-3 space-y-1.5">
                    {selected.mode === "direction" ? (
                      <p className="text-xs text-[var(--muted-foreground)]">
                        方向目标 · <GoalSourceLabel source={selected.metric?.source} /> ·
                        已积累 {selected.progress.current}
                        {selected.progress.note
                          ? ` · ${selected.progress.note}`
                          : ""}
                      </p>
                    ) : (
                      <>
                        {ordinaryGoal ? <>
                          <p className="text-sm font-semibold tabular-nums text-[var(--primary)] [overflow-wrap:anywhere]">{`${selected.progress.current} / ${selected.progress.target} ${overviewUnit}`}<span className="ml-2 text-xs">{Math.round(selected.progress.value * 100)}%</span></p>
                          {selected.progress.note && <p className="text-xs text-[var(--muted-foreground)]">{selected.progress.note}</p>}
                        </> : <p className="text-xs text-[var(--muted-foreground)]">
                          <GoalSourceLabel source={selected.metric?.source} /> · 年度累计{" "}
                          {selected.progress.current}
                          {selected.progress.target > 0 &&
                            ` / ${selected.progress.target} · 还剩 ${Math.max(selected.progress.target - selected.progress.current, 0)}`}
                          {selected.progress.note
                            ? ` · ${selected.progress.note}`
                            : ""}
                        </p>}
                        <div
                          role="progressbar"
                          aria-label="目标进度"
                          aria-valuemin={0}
                          aria-valuemax={100}
                          aria-valuenow={Math.round(selected.progress.value * 100)}
                          className="h-2 w-full rounded-full bg-[var(--muted)]"
                        >
                          <div
                            className="h-2 rounded-full bg-[var(--primary)]"
                            style={{
                              width: `${Math.min(Math.round(selected.progress.value * 100), 100)}%`,
                            }}
                          />
                        </div>
                        {!ordinaryGoal && detail.data?.time && (
                          <p className="text-[11px] text-[var(--muted-foreground)]">
                            时间进度参考 {Math.round(detail.data.time.elapsed * 100)}% · {detail.data.time.label}
                            {detail.data.time.label !== "持平" && ` ${Math.round(Math.abs(detail.data.time.delta) * 100)}%`}
                          </p>
                        )}
                      </>
                    )}
                    {selected.reward && (
                      <p className="text-xs">奖励 · {selected.reward}</p>
                    )}
                    {detail.data?.goal.body && (
                      <p className="whitespace-pre-wrap break-words text-xs text-[var(--muted-foreground)]">
                        {detail.data.goal.body}
                      </p>
                    )}
                    {detail.error && (
                      <p role="alert" className="text-xs text-red-600">
                        目标详情加载失败，编辑与关联创建暂不可用。
                        <button
                          onClick={() => void detail.mutate()}
                          className={button}
                        >
                          重试
                        </button>
                      </p>
                    )}
                  </div>
                </section>
                {!ordinaryGoal && selected.mode !== "direction" && (() => {
                  const entry = detail.data?.monthly.find((m) => m.month === context.month && m.count !== 0);
                  if (!entry) return null;
                  const unit = selectedSource?.kind === "quantity"
                    ? quantityDefinitions?.quantities.find((q) => selectedSource.terms.some((t) => t.name === q.id))?.unit ?? ""
                    : "";
                  return (
                    <section className={panel}>
                      <h3 className="text-sm font-medium">本月指标</h3>
                      <p className="mt-1 text-xs text-[var(--muted-foreground)]">
                        本月已完成 {entry.count}{unit ? ` ${unit}` : ""}
                      </p>
                    </section>
                  );
                })()}
                  <section aria-label="全部任务" className={`${panel} space-y-3`}>
                    <h3 className="text-sm font-medium">全部任务</h3>
                    {scoped.length > 0 && <GoalTaskTree key={selected.rel} plans={scoped} appleEvents={appleEvents} busy={busy} onTreeDrop={movePlanInTree} renderPlan={plan => planRow(plan, "row")} renderDragPreview={planDragPreview} />}
                    <SourceRecords records={sourceRecords} />
                    {sourceData.error && <p role="alert" className="text-xs">来源记录加载失败<button className={tool} onClick={() => void sourceData.mutate()}>重试</button></p>}
                    {!scoped.length && !sourceRecords.length && !sourceData.error && (
                      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-dashed border-[var(--border)] px-3 py-2 text-xs">
                        <span className="text-[var(--muted-foreground)]">
                          暂无任务。使用上方「新增」创建第一个任务。
                        </span>
                        <button
                          className={tool}
                          disabled={busy || !detail.data || !!detail.error}
                          onClick={() => void openGoalEditor(selected)}
                        >
                          编辑目标关联
                        </button>
                        <button
                          className={tool}
                          onClick={() => {
                            navigate({ rail: "pool" });
                            setRailOpen(true);
                            if (railToggle.current?.getClientRects().length) railToggle.current.focus();
                          }}
                        >
                          去冒险池看看
                        </button>
                      </div>
                    )}
                  </section>
                {overdue.length > 0 && (
                  <details className={panel}>
                    <summary className="cursor-pointer text-sm">
                      之前没做的 ({overdue.length})
                    </summary>
                    <div className="my-3 flex flex-wrap items-center justify-end gap-2">
                      <label className="text-xs">
                        批量改期至{" "}
                        <input
                          type="date"
                          value={batchDate}
                          onChange={(e) => setBatchDate(e.target.value)}
                          className={button}
                        />
                      </label>
                      <button
                        className={button}
                        disabled={busy || !batchDate || !overdue.some(p => p.schedule.precision === "day")}
                        onClick={() => reschedule(overdue, batchDate)}
                      >
                        重新安排全部
                      </button>
                    </div>
                    <div className="min-w-0 divide-y divide-[var(--border)] rounded-xl border border-[var(--border)]">
                      {overdue.map((p) => planRow(p, "row"))}
                    </div>
                  </details>
                )}
                {goalPool.length > 0 && (
                  <section className={panel}>
                    <h3 className="text-sm font-medium">
                      待领取 · 挂在「{selected.title}」的灵感
                    </h3>
                    <div className="mt-2 space-y-2">
                      {goalPool.map((item) => (
                        <div
                          key={item.id}
                          className="rounded-xl border border-dashed border-[var(--border)] p-3 text-sm"
                        >
                          <p className="break-words">{item.title}</p>
                          {claimPoolId === item.id ? (
                            <ClaimForm
                              today={today}
                              goals={goals}
                              defaultGoal={selected.rel}
                              busy={busy}
                              onConfirm={(schedule, goalRel) => {
                                claimPlan(item.id, schedule, goalRel);
                                setClaimPoolId(null);
                              }}
                              onCancel={() => setClaimPoolId(null)}
                            />
                          ) : (
                            <div className="mt-2">
                              <button
                                className={`${button} border-[var(--primary)] text-[var(--primary)]`}
                                disabled={busy}
                                onClick={() => setClaimPoolId(item.id)}
                              >
                                领取
                              </button>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  </section>
                )}
                {!isWork && (habitsHook.error || relevantHabits.length > 0) && <section className={panel}>
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-medium">相关习惯</h3>
                    <button
                      className="text-xs text-[var(--muted-foreground)] hover:underline"
                      onClick={() => navigate({ workspace: "habits" })}
                    >
                      管理
                    </button>
                  </div>
                  {habitsHook.error ? (
                    <p role="alert" className="mt-2 text-xs text-red-600">
                      习惯加载失败，请在习惯管理中重试。
                    </p>
                  ) : (
                    <RelatedHabits
                      habits={relevantHabits}
                      today={today}
                      source={selected.metric?.source}
                      sources={selected.sources}
                      detailHref={href}
                    />
                  )}
                </section>}
                <GoalJournal key={`journal:${selected.rel}`} goalRel={selected.rel} metricSource={selected.metric?.source} taskSeries={taskSeries} presentation="taskbook" hideComposer goalTargets={goalTargets} onGoalNavigate={goal => navigate({ goal, parent: "" })} allHref={modePath(mode, `/goals/${encodeURIComponent(selected.title)}?year=${selected.year}#journal`)} domain={mode} />
              </>
            )}
          </section>
        </div>
      )}
      {goalContextMenu && <GoalContextMenu {...goalContextMenu}
        onClose={() => setGoalContextMenu(null)}
        onAction={action => {
          const { goal } = goalContextMenu;
          if (action === "archive") void archiveWorkspaceGoal(goal);
          else void openGoalEditor(goal, action === "delete");
        }} />}
      {goalDialog && (
        <GoalFormDialog
          initialCategory={initialCategory}
          initial={goalDialog === "create" ? undefined : goalDialog.initial}
          confirmDeletionOnOpen={goalDialog !== "create" && goalDialog.confirmDeletion}
          categories={[...new Set(goals.map((g) => g.category || uncategorized))].filter((c) => c !== uncategorized)}
          onClose={() => setGoalDialog(null)}
          onArchived={didArchiveGoal}
          onDeleted={async () => {
            if (goalDialog === "create") return;
            await globalMutate(goalDetailEndpoint(goalDialog.initial, mode), undefined, { revalidate: false });
            clearRemovedGoalSelection(goalDialog.initial);
          }}
          onSave={goalsHook.save}
        />
      )}
      {!isWork && eventDialog && (
        <EventDialog
          {...(eventDialog.event !== undefined ? { event: eventDialog.event } : {})}
          today={today}
          onClose={() => setEventDialog(null)}
          onSaved={async () => {
            await Promise.all([
              globalMutate(
                (key) =>
                  typeof key === "string" &&
                  (key.startsWith("/api/events") || key === "/api/goals"),
              ),
              detail.mutate(),
            ]);
          }}
        />
      )}
      {sheetDate && <DaySheet
        key={sheetDate}
        date={sheetDate}
        plans={plans}
        busy={busy}
        renderPlan={p => planRow(p, "row")}
        onClose={() => setSheetDate(null)}
        onViewDay={() => navigateGlobal({ exec: "today", date: sheetDate })}
        onCreate={() => createPlan(null, sheetDate)}
      />}
      {planDialog && (
        <PlanDialog
          key={planDialog.plan.id}
          plan={planDialog.plan}
          creating={planDialog.create}
          goals={goals}
          quantityUnits={quantityUnits} quantityUnit={quantityUnit(planDialog.plan.contribution?.source)}
          onRecordSaved={async () => { await globalMutate(key => typeof key === "string" && key.startsWith("/api/goals/journal?")); }}
          quantity={planDialog.plan.parentId === null && (planDialog.plan.contribution?.source.startsWith("quantity:") || planDialog.create && goals.find(g => g.rel === planDialog.plan.goal?.rel)?.metric?.source.startsWith("quantity:")) || false}
          draftKey={planDialog.create ? `taskbook:new:${planDialog.plan.goal?.rel ?? ""}:${planDialog.plan.parentId ?? ""}:${planDialog.plan.schedule.precision === "day" ? planDialog.plan.schedule.start : ""}` : undefined}
          ancestry={ancestry(planDialog.plan)}
          hasChildren={allPlans.some(p => p.parentId === planDialog.plan.id)}
          onDelete={planDialog.create ? undefined : async () => {
            if (!(await write({ kind: "remove", id: planDialog.plan.id })))
              throw lastWriteError.current ?? new Error("删除未确认。草稿已保留，请检查当前状态。");
          }}
          onClose={() => setPlanDialog(null)}
          synced={planDialog.create ? undefined : appleSynced.has(planDialog.plan.id)}
          onSyncChange={async () => {
            await taskbook.refresh();
          }}
          onSave={async (plan) => {
            const command: TaskbookCommand = planDialog.create
              ? { kind: "create", plan }
              : {
                  kind: "edit",
                  id: plan.id,
                  patch: {
                    title: plan.title,
                    notes: plan.notes,
                    schedule: plan.schedule,
                    ddl: plan.ddl ?? false,
                    ...(plan.amount !== undefined ? { amount: plan.amount } : {}),
                    ...(plan.quantityDate !== undefined ? { quantityDate: plan.quantityDate } : {}),
                    ...(plan.goal?.rel !== planDialog.plan.goal?.rel ? { goal: plan.goal } : {}),
                  },
                };
            if (
              !(await write(
                command,
                 planDialog.create || plan.amount !== planDialog.plan.amount || plan.quantityDate !== planDialog.plan.quantityDate
                  ? undefined
                  : {
                      kind: "edit",
                      id: plan.id,
                      patch: {
                        title: planDialog.plan.title,
                        notes: planDialog.plan.notes,
                        schedule: planDialog.plan.schedule,
                        ddl: planDialog.plan.ddl ?? false,
                      },
                    },
              ))
            )
              throw lastWriteError.current ?? new Error("保存未确认。草稿已保留，请检查当前状态。");
          }}
        />
      )}
    </div>
  );
}
