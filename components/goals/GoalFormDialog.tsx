"use client";

import { useId, useMemo, useRef, useState } from "react";
import type { HabitFreq } from "@/lib/habits/definitions";
import { habitTarget } from "@/lib/habits/frequency";
import type { HabitDefPayload } from "@/lib/hooks/useHabits";
import clsx from "clsx";
import { Star } from "lucide-react";
import dayjs from "dayjs";
import IconPicker from "@/components/habits/IconPicker";
import { DEFAULT_ICON_TINT } from "@/components/ui/tints";
import DialogHeader, { dialogAction } from "@/components/ui/DialogHeader";
import Modal from "@/components/ui/Modal";
import QuantitySyncHint from "./QuantitySyncHint";
import GoalSourceLabel from "./GoalSourceLabel";
import { useHabits } from "@/lib/hooks/useHabits";
import { usePathname } from "next/navigation";
import { modeFromPathname } from "@/lib/mode";
import type { GoalInput } from "@/lib/goals/goals";
import type { GoalItem } from "@/lib/hooks/useGoals";
import type { Goal } from "@/lib/goals/goals";
import type { GoalSetupOptions } from "@/lib/goals/setup";
import { targetUnits } from "@/lib/goals/target";
import { parseMetricSource } from "@/lib/goals/metric-source";
import { buildMetric } from "@/lib/goals/form-model";
import { goalPeriodError } from "@/lib/goals/period";
import { archiveGoal, goalDetailEndpoint } from "@/lib/goals/client-actions";
import useSWR, { useSWRConfig } from "swr";
import { useRouter } from "next/navigation";
import { refreshTaskbook } from "@/lib/hooks/refreshTaskbook";
import type { QuantityDefinition } from "@/lib/quantities/definitions";

type SourceKind = "habit" | "library" | "quantity" | "event" | "plans" | "manual";

const SOURCE_LABELS: Record<SourceKind, string> = {
  habit: "习惯打卡",
  library: "图书馆读完",
  quantity: "数量累计",
  event: "事件次数",
  plans: "计划勾选",
  manual: "手动百分比",
};

function sourceOf(item: GoalItem): { kind: SourceKind | "existing"; arg: string } {
  const s = item.metric?.source ?? "manual";
  const parsed = parseMetricSource(s);
  if (parsed.kind === "habit") return { kind: "habit", arg: parsed.terms.map((t) => t.name).join(" + ") };
  if (parsed.kind === "quantity") return { kind: "quantity", arg: parsed.terms.map((t) => t.name).join(" + ") };
  if (parsed.kind === "event") return { kind: "event", arg: parsed.terms.map((t) => t.name).join(" + ") };
  if (parsed.kind === "library") return { kind: "library", arg: "" };
  if (parsed.kind === "plans") return { kind: "plans", arg: "" };
  return { kind: parsed.kind === "manual" ? "manual" : "existing", arg: s };
}

/** 简单 chips 输入:Enter 添加,点 × 删除。 */
function ChipsInput({
  values, onChange, placeholder, ariaLabel,
}: {
  values: string[];
  onChange: (next: string[]) => void;
  placeholder: string;
  ariaLabel: string;
}) {
  const [draft, setDraft] = useState("");
  const add = () => {
    const v = draft.trim();
    if (v !== "" && !values.includes(v)) onChange([...values, v]);
    setDraft("");
  };
  return (
    <div className="flex flex-wrap items-center gap-1.5 rounded-[10px] border border-[var(--border)] bg-[var(--muted)] px-2 py-1.5">
      {values.map((v) => (
        <span key={v} className="flex items-center gap-1 rounded-full bg-[var(--card)] px-2 py-0.5 text-xs">
          {v}
          <button type="button" aria-label={`移除 ${v}`} onClick={() => onChange(values.filter((x) => x !== v))}>×</button>
        </span>
      ))}
      <input
        aria-label={ariaLabel}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(); } }}
        onBlur={add}
        placeholder={values.length === 0 ? placeholder : ""}
        className="min-w-[120px] flex-1 bg-transparent px-1 py-1 text-[13px] outline-none"
      />
    </div>
  );
}

const inputCls =
  "w-full rounded-[10px] border border-[var(--border)] bg-[var(--muted)] px-3 py-2 text-[13.5px] outline-none focus:border-[var(--primary)]";
const labelCls =
  "mb-1 block text-xs font-semibold text-[var(--muted-foreground)]";

export default function GoalFormDialog({
  initial,
  categories,
  initialCategory = "",
  confirmDeletionOnOpen = false,
  onClose,
  onSave,
  onDeleted,
  onArchived,
}: {
  /** 编辑时传入现有目标;新建为 undefined */
  initial?: GoalItem & Partial<Pick<Goal, "body" | "taskbookPolicy">>;
  /** 已有分类 */
  categories: string[];
  initialCategory?: string;
  confirmDeletionOnOpen?: boolean;
  onClose: () => void;
  onSave: (input: GoalInput & { originalTitle?: string }, editing: boolean) => Promise<void>;
  onDeleted?: () => Promise<void>;
  onArchived?: (goal: GoalItem) => void;
}) {
  const editing = initial !== undefined;
  /** 本对话框同时服务两域:work 域目标进度只认计划勾选/手动(work-life-parity D5)。 */
  const domain = modeFromPathname(usePathname());
  const isWork = domain === "work";
  const initSource = editing ? sourceOf(initial) : { kind: (isWork ? "plans" : "habit") as SourceKind, arg: "" };
  const year = initial?.year ?? dayjs().year();
  const defaultStart = `${year}-01-01`;
  const defaultEnd = `${year}-12-31`;

  const [title, setTitle] = useState(initial?.title ?? "");
  const [category, setCategory] = useState(initial?.category ?? initialCategory);
  const [newCategory, setNewCategory] = useState(false);
  const [newCategoryName, setNewCategoryName] = useState("");
  const categoryOptions = Array.from(new Set([...categories, category].filter(Boolean)));
  const [icon, setIcon] = useState(initial?.icon ?? "target");
  const [iconTint, setIconTint] = useState(initial?.iconTint ?? DEFAULT_ICON_TINT);
  const [reward, setReward] = useState(initial?.reward ?? "");
  const [priority, setPriority] = useState(initial?.priority ?? 0);
  const [start, setStart] = useState(initial?.start ?? defaultStart);
  const [end, setEnd] = useState(initial?.end ?? defaultEnd);
  const [kind, setKind] = useState<SourceKind | "existing">(initSource.kind);
  const [habitName, setHabitName] = useState(initSource.kind === "habit" ? initSource.arg : "");
  const [quantityNames] = useState<string[]>(
    initSource.kind === "quantity" && initSource.arg !== "" ? initSource.arg.split(" + ") : []
  );
  const [quantityUnit, setQuantityUnit] = useState<string | null>(null);
  const [allowNegative, setAllowNegative] = useState<boolean | null>(null);
  const [quantityHabit, setQuantityHabit] = useState("");
  const [eventType, setEventType] = useState(initSource.kind === "event" ? initSource.arg : "");
  const [manualTarget, setTarget] = useState(initial?.metric?.target ?? 10);
  const [progress, setProgress] = useState(initial?.manualProgress ?? 0);
  const [mode, setMode] = useState<"metric" | "direction">(
    initial?.mode ?? "metric"
  );
  // 就地新建习惯
  const [newHabit, setNewHabit] = useState(false);
  const [newHabitName, setNewHabitName] = useState("");
  const [newHabitFreq, setNewHabitFreq] = useState<HabitFreq>("daily");
  const habitAttempt = useRef<HabitDefPayload | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(editing && confirmDeletionOnOpen);
  const writeLock = useRef(false);
  const deletionAcknowledged = useRef(false);
  const [deletionComplete, setDeletionComplete] = useState(false);
  const deletionUncertain = useRef(false);
  const { mutate: revalidate } = useSWRConfig();
  const router = useRouter();
  async function remove() {
    if (!initial || saving || writeLock.current) return;
    writeLock.current = true; setSaving(true); setError(null);
    try {
      if (!deletionAcknowledged.current) {
        const endpoint = goalDetailEndpoint(initial, domain);
        if (deletionUncertain.current) {
          // A title can be reused. After a lost response, never repeat DELETE
          // against that title; only reconcile an authoritative absence.
          const response = await fetch(endpoint, { cache: "no-store" });
          const body = await response.json().catch(() => null);
          if (response.status !== 404 || body?.error !== "目标不存在") {
            throw new Error(response.ok
              ? "该名称下仍有目标，删除结果未确认。请重新加载并检查目标后再操作。"
              : body?.error ?? `检查删除结果失败: ${response.status}`);
          }
        } else {
          let response: Response;
          try {
            response = await fetch(endpoint, { method: "DELETE" });
          } catch (err) {
            deletionUncertain.current = true;
            throw err;
          }
          if (!response.ok) {
            const body = await response.json().catch(() => null);
            throw new Error(body?.error ?? `删除失败: ${response.status}`);
          }
        }
        deletionAcknowledged.current = true;
        setDeletionComplete(true);
      }
      await refreshTaskbook(revalidate, () => router.refresh());
      await onDeleted?.();
      onClose();
    } catch (err) { setError(err instanceof Error ? err.message : "删除失败，草稿已保留"); }
    finally { writeLock.current = false; setSaving(false); }
  }
  const [error, setError] = useState<string | null>(null);
  const [operationId, setOperationId] = useState(() => crypto.randomUUID());
  const [createdHabit, setCreatedHabit] = useState<string | null>(null);
  const [habitUncertain, setHabitUncertain] = useState(false);
  const [notes, setNotes] = useState(initial?.body ?? "");
  const [pendingInput, setPendingInput] = useState<(GoalInput & { setup: GoalSetupOptions; originalTitle?: string }) | null>(null);
  const headingId = useId();
  const draft = JSON.stringify([
    title, category, newCategory, newCategoryName, icon, iconTint, reward, priority,
    start, end, kind, habitName, quantityUnit, allowNegative, quantityHabit, eventType,
    manualTarget, progress, mode, newHabit, newHabitName, newHabitFreq, notes,
  ]);
  const [originalDraft] = useState(draft);
  const canArchive = editing && initial.status !== "archived";
  const archiveDisabled = saving || confirmDelete || pendingInput !== null || habitUncertain;

  async function archive() {
    if (!canArchive || archiveDisabled || writeLock.current) return;
    if (draft !== originalDraft && !window.confirm("归档将放弃未保存的修改。确定归档？")) return;
    writeLock.current = true;
    setSaving(true);
    setError(null);
    try {
      await archiveGoal(initial, domain, revalidate);
      onArchived?.(initial);
      await refreshTaskbook(revalidate, () => router.refresh());
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "归档失败");
    } finally {
      writeLock.current = false;
      setSaving(false);
    }
  }

  const close = () => {
    if (saving || writeLock.current) return;
    if ((createdHabit || habitUncertain) && !window.confirm(`习惯${createdHabit ?? newHabitName}可能已保留；关闭不会删除它。确定关闭？`)) return;
    if (!createdHabit && !habitUncertain && draft !== originalDraft && !window.confirm("放弃尚未保存的目标修改？")) return;
    onClose();
  };

  const { habits, definitions = [], saveDefinition } = useHabits(isWork ? null : dayjs().format("YYYY-MM-DD"));
  const selectedHabit = newHabit ? { freq: newHabitFreq } : definitions.find(habit => habit.id === habitName && !habit.deleted) ?? habits.find(habit => habit.id === habitName);
  const automaticTarget = mode === "metric" && kind === "habit" && selectedHabit
    ? habitTarget(selectedHabit, start, end) : null;
  const target = automaticTarget ?? manualTarget;
  const { data: quantityData } = useSWR<{ quantities: QuantityDefinition[] }>("/api/quantities/definitions", async (url: string) => {
    const response = await fetch(url);
    if (!response.ok) throw new Error("Quantity definitions unavailable");
    return response.json();
  });
  const syncHintQuantity = quantityNames.length === 1
    ? (quantityData?.quantities ?? []).find(q => q.id === quantityNames[0]) ?? null
    : null;

  const save = async () => {
    if (saving || writeLock.current || confirmDelete || deletionAcknowledged.current) return;
    const t = title.trim();
    if (t === "") {
      setError("名称不能为空");
      return;
    }
    const selectedCategory = (newCategory ? newCategoryName : category).trim();
    if (newCategory && selectedCategory === "") {
      setError("分类名称不能为空");
      return;
    }
    // direction 模式无达标线：编辑时保留原 target 不动（隐藏不删除）；新建不写 target
    const savedTarget = mode === "metric" ? target : initial?.metric?.target;
    const retainedQuantity = editing && initSource.kind === "quantity" && quantityUnit === null && allowNegative === null;
    if (kind === "quantity" && !retainedQuantity && !(quantityUnit ?? syncHintQuantity?.unit ?? "").trim()) { setError("请填写单位"); return; }
    const built = kind === "quantity" ? { metric: { source: quantityNames.length === 1 ? `quantity:${quantityNames[0]}` : "quantity:new" } } : kind === "habit" && newHabit && !createdHabit ? { metric: undefined } : buildMetric({
      kind,
      habitName: newHabit ? (createdHabit ?? newHabitName.trim()) : habitName,
      quantityNames,
      eventType,
      existingMetric: initial?.metric,
    });
    if ("error" in built) {
      setError(built.error);
      return;
    }
    const targetable = kind === "habit" || kind === "quantity" || kind === "library" || kind === "event";
    let metric: GoalInput["metric"] =
      built.metric && savedTarget !== undefined && targetable ? { ...built.metric, target: savedTarget } : built.metric;

    if (!pendingInput) {
      const periodError = goalPeriodError(start, end);
      if (periodError) { setError(periodError); return; }
      if (mode === "metric" && (!editing || initial?.taskbookPolicy === "v1")) {
        try {
          if ((kind === "habit" || kind === "quantity") && targetUnits(target, kind === "quantity" ? "quantity:q_validate" : `${kind}:`) < (kind === "habit" ? 0 : 1)) throw new Error("目标次数非法");
        } catch (error) { setError((error as Error).message); return; }
      }
    }

    writeLock.current = true;
    setSaving(true);
    setError(null);
    try {
      // 就地新建习惯:先建定义并回链目标,再保存目标
      if (kind === "habit" && newHabit && !createdHabit && !pendingInput) {
        const payload = habitAttempt.current ?? { name: newHabitName.trim(), freq: newHabitFreq, promptForNote: false, operationId: crypto.randomUUID() };
        habitAttempt.current = payload;
        setHabitUncertain(true);
        let savedName = "";
        await saveDefinition(payload, undefined, result => { savedName = result.id; });
        setCreatedHabit(savedName);
        metric = { source: `habit:${savedName}`, ...(savedTarget !== undefined ? { target: savedTarget } : {}) };
        setHabitUncertain(false);
      }
      const input: GoalInput & { setup: GoalSetupOptions; originalTitle?: string } = pendingInput ?? {
          year,
          title: t,
          icon,
          iconTint,
          ...(editing && t !== initial.title ? { originalTitle: initial.title } : {}),
          ...(selectedCategory !== "" ? { category: selectedCategory } : {}),
          ...(priority > 0 ? { priority } : {}),
          ...(reward.trim() !== "" ? { reward: reward.trim() } : {}),
          status: initial?.status ?? "active",
          ...(start !== defaultStart || initial?.start !== undefined ? { start } : {}),
          ...(end !== defaultEnd || initial?.end !== undefined ? { end } : {}),
          metric,
          ...(kind === "quantity" && !retainedQuantity ? { quantity: { unit: (quantityUnit ?? syncHintQuantity?.unit ?? "").trim(), allowNegative: allowNegative ?? syncHintQuantity?.allowNegative ?? false, ...(quantityHabit ? { habitId: quantityHabit } : {}) } } : {}),
          mode,
          ...(kind === "manual" ? { progress } : {}),
          setup: {
            operationId,
            ...(initial?.body !== undefined && notes !== initial.body ? { body: notes, expectedBody: initial.body } : {}),
          },
        };
      setPendingInput(input);
      await onSave(input, editing);
      onClose();
    } catch (err) {
      const status = (err as { status?: number }).status;
      if (!pendingInput && !createdHabit && status && status >= 400 && status < 500) {
        habitAttempt.current = null;
        setHabitUncertain(false);
      }
      setError(err instanceof Error ? err.message : "保存失败");
    } finally {
      writeLock.current = false;
      setSaving(false);
    }
  };

  return (
    <Modal labelledBy={headingId} onCancel={close} mobileSheet>
      <DialogHeader id={headingId} title={editing ? `编辑「${initial.title}」` : "新建目标"}>
        {canArchive && <button type="button" aria-label="归档目标" disabled={archiveDisabled} onClick={() => void archive()} className={dialogAction.neutral}>归档</button>}
        {editing && <button type="button" disabled={saving || pendingInput !== null || confirmDelete} onClick={() => setConfirmDelete(true)} className={dialogAction.danger}>删除目标</button>}
        <button type="button" onClick={close} disabled={saving} className={dialogAction.neutral}>取消</button>
        <button type="button" onClick={save} disabled={saving || confirmDelete} className={dialogAction.primary}>{saving ? "处理中…" : "保存"}</button>
      </DialogHeader>
      <div className="p-5">
        {error && <p role="alert" className="mb-3 text-sm text-red-600">{error}</p>}
        {editing && confirmDelete && <div className="mb-4 space-y-2 border-b border-[var(--border)] pb-3 text-xs">
          <p>删除目标不会删除习惯、打卡与历史记录；已有计划保留并断开目标关联。</p>
            <p>确认删除「{initial.title}」？此操作不可恢复。</p>
            <button type="button" disabled={saving} onClick={() => void remove()} className="min-h-10 rounded-xl border border-red-200 px-3 text-red-600">确认删除目标</button>
            <button type="button" disabled={saving || deletionComplete} onClick={() => setConfirmDelete(false)} className="min-h-10 px-3">返回编辑</button>
        </div>}
        {pendingInput && <div className="mb-3 text-xs" role="status">保留上次提交，可直接重试。<button type="button" className="ml-2 underline" disabled={saving} onClick={() => {
          if (!window.confirm("请先检查上次保存结果。修改将开始新的提交；已保存的习惯不会删除。继续？")) return;
          setPendingInput(null); setOperationId(crypto.randomUUID());
        }}>修改草稿 / 处理冲突</button></div>}
        <fieldset disabled={saving || confirmDelete || pendingInput !== null || habitUncertain}>

        <label className="mb-3 block">
          <span className={labelCls}>名称</span>
          <input
            data-dialog-focus
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="如:绘画10次、读完12本书"
            className={inputCls}
          />
        </label>

        <div className="mb-3">
          <span className={labelCls}>图标</span>
          <IconPicker value={icon} suggestFor={title} onChange={setIcon} tint={iconTint} onTintChange={setIconTint} />
        </div>

        <div className="mb-3">
          <span className={labelCls}>模式</span>
          <div className="grid grid-cols-2 gap-2">
            {(
              [
                ["metric", "严格", "有量化指标与整体目标，适合硬目标"],
                ["direction", "轻松", "只累计事实，无达标线，适合爱好与成长"],
              ] as const
            ).map(([value, label, hint]) => (
              <button
                key={value}
                type="button"
                aria-pressed={mode === value}
                onClick={() => setMode(value)}
                className={`rounded-xl border p-3 text-left ${mode === value ? "border-[var(--primary)] bg-[var(--muted)]" : "border-[var(--border)]"}`}
              >
                <span className="block text-xs font-semibold">{label}</span>
                <span className="mt-1 block text-[11px] text-[var(--muted-foreground)]">
                  {hint}
                </span>
              </button>
            ))}
          </div>
          {editing && (initial.mode ?? "metric") !== mode && (
            <p className="mt-1 text-[11px] text-[var(--muted-foreground)]">
              切换模式只改呈现：原指标与整体目标保留，切回可恢复。
            </p>
          )}
        </div>

        <div className="mb-3">
          <label htmlFor="goal-category" className={labelCls}>分类(可新建)</label>
          <div className="flex items-center gap-2">
            {newCategory ? (
              <input
                id="goal-category"
                autoFocus
                value={newCategoryName}
                onChange={(e) => setNewCategoryName(e.target.value)}
                placeholder="输入新分类名称"
                className={inputCls}
              />
            ) : (
              <select
                id="goal-category"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className={inputCls}
              >
                <option value="">未分类</option>
                {categoryOptions.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            )}
            <button
              type="button"
              onClick={() => setNewCategory(!newCategory)}
              className="flex-none rounded-full bg-[var(--muted)] px-3 py-2 text-xs font-semibold text-[var(--primary)]"
            >
              {newCategory ? "取消新增" : "新增分类"}
            </button>
          </div>
        </div>

        <label className="mb-3 block">
          <span className={labelCls}>奖励(可选)</span>
          <input
            value={reward}
            onChange={(e) => setReward(e.target.value)}
            placeholder="如:买那块画板"
            className={inputCls}
          />
        </label>

        <div className="mb-3">
          <span className={labelCls}>进度来源</span>
          {kind === "existing" && <p className="mb-2 text-xs">保留现有来源：<GoalSourceLabel source={initial?.metric?.source} />。只有明确选择其他来源才会替换。</p>}
          <div className="flex flex-wrap gap-1.5">
            {(Object.keys(SOURCE_LABELS) as SourceKind[]).filter((k) => !isWork || k === "plans" || k === "manual").map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => setKind(k)}
                className={clsx(
                  "rounded-full px-3 py-1.5 text-xs font-semibold",
                  kind === k
                    ? "bg-[var(--primary)] text-white"
                    : "bg-[var(--muted)] text-[var(--muted-foreground)]"
                )}
              >
                {SOURCE_LABELS[k]}
              </button>
            ))}
          </div>
        </div>

        {kind === "habit" && (
          <div className="mb-3">
            <span className={labelCls}>关联习惯</span>
            {!newHabit ? (
              <div className="flex items-center gap-2">
                <select
                  value={habitName}
                  onChange={(e) => setHabitName(e.target.value)}
                  className={inputCls}
                >
                  <option value="">选择已有习惯…</option>
                  {initSource.kind === "habit" && initSource.arg && !habits.some(habit => habit.id === initSource.arg) && (
                    <option disabled value={initSource.arg}>保留已有来源（当前不可选）</option>
                  )}
                  {habits.map((habit) => (
                    <option key={habit.id} value={habit.id}>
                      {habit.name}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => setNewHabit(true)}
                  className="flex-none rounded-full bg-[var(--muted)] px-3 py-2 text-xs font-semibold text-[var(--primary)]"
                >
                  就地新建
                </button>
              </div>
            ) : (
              <div className="flex items-center gap-2">
                <input
                  value={newHabitName}
                  onChange={(e) => setNewHabitName(e.target.value)}
                  placeholder="新习惯名称"
                  className={inputCls}
                />
                <select
                  value={typeof newHabitFreq === "object" ? "monthly" : String(newHabitFreq)}
                  onChange={(e) =>
                    setNewHabitFreq(
                      e.target.value === "monthly" ? { type: "monthly", count: 1 } : e.target.value === "daily"
                        ? "daily"
                        : Number(e.target.value)
                    )
                  }
                  className="w-28 flex-none rounded-[10px] border border-[var(--border)] bg-[var(--muted)] px-2 py-2 text-xs outline-none"
                >
                  <option value="daily">每天</option>
                  <option value="monthly">每月</option>
                  {[1, 2, 3, 4, 5, 6].map((n) => (
                    <option key={n} value={n}>
                      每周{n}次
                    </option>
                  ))}
                </select>
                {typeof newHabitFreq === "object" && <input aria-label="每月次数" type="number" min={1} step={1} value={newHabitFreq.count} onChange={e => setNewHabitFreq({ type: "monthly", count: Number(e.target.value) })} className="w-16 rounded border p-2 text-xs" />}
                <button
                  type="button"
                  onClick={() => setNewHabit(false)}
                  className="flex-none text-xs text-[var(--muted-foreground)]"
                >
                  选已有
                </button>
              </div>
            )}
            {createdHabit && <p className="mt-2 text-xs">已创建并保留习惯：{createdHabit}。目标失败可重试，不会再次创建。</p>}
            {habitUncertain && <p role="alert" className="mt-2 text-xs">习惯创建结果未确认，点击保存将使用同一操作凭据重试，草稿已保留。</p>}
          </div>
        )}

        {kind === "quantity" && (
          <div className="mb-3">
            <label className={labelCls} htmlFor="goal-quantity-unit">
              单位
              {syncHintQuantity && <QuantitySyncHint quantity={syncHintQuantity} />}
            </label>
            <input id="goal-quantity-unit" className={inputCls} value={quantityUnit ?? syncHintQuantity?.unit ?? ""} onChange={event => setQuantityUnit(event.target.value)} placeholder="如：元、次、个" />
            <label className="mt-2 flex items-center gap-2 text-xs"><input type="checkbox" checked={allowNegative ?? syncHintQuantity?.allowNegative ?? false} onChange={event => setAllowNegative(event.target.checked)} />允许负数新增</label>
            <p className="mt-1 text-xs text-[var(--muted-foreground)]">数量由此目标独占，无需先创建习惯或连接服务。</p>
            {!editing && <label className="mt-3 block">
              <span className={labelCls}>关联已有习惯（可选）</span>
              <select id="goal-quantity-habit" className={inputCls} value={quantityHabit} onChange={event => {
                const id = event.target.value;
                setQuantityHabit(id);
                const habit = [...definitions, ...habits].find(h => h.id === id);
                const quantity = quantityData?.quantities.find(q => q.id === habit?.quantity);
                if (quantity?.unit) setQuantityUnit(quantity.unit);
              }}>
                <option value="">不关联习惯</option>
                {Array.from(new Map([...habits, ...definitions].map(h => [h.id, h])).values()).filter(h => !("deleted" in h && h.deleted) && !("archived" in h && h.archived)).map(h => <option key={h.id} value={h.id}>{h.name}</option>)}
              </select>
              <span className="mt-1 block text-xs text-[var(--muted-foreground)]">习惯只记录做没做；已有数量与同步绑定会原样沿用，冲突时不会覆盖。</span>
            </label>}
          </div>
        )}

        {kind === "event" && (
          <label className="mb-3 block">
            <span className={labelCls}>事件类型(英文 slug,如 travel / social)</span>
            <input
              value={eventType}
              onChange={(e) => setEventType(e.target.value)}
              placeholder="如:travel"
              className={inputCls}
            />
          </label>
        )}

        {mode === "metric" && (kind === "habit" || kind === "quantity" || kind === "library" || kind === "event") && (
          <label className="mb-3 block">
            <span className={labelCls}>{kind === "quantity" ? "目标值(周期内)" : "目标次数(周期内)"}</span>
            <input
              type="number"
              min={kind === "quantity" ? 0.001 : kind === "habit" ? 0 : 1}
              step={kind === "quantity" ? 0.001 : 1}
              readOnly={kind === "habit"}
              value={target}
              onChange={(e) => setTarget(Number(e.target.value))}
              className={inputCls}
            />
            {kind === "habit" && <span className="mt-1 block text-xs text-[var(--muted-foreground)]">根据习惯频率和目标周期自动计算，修改后实时更新。</span>}
          </label>
        )}

        {kind === "manual" && (
          <label className="mb-3 block">
            <span className={labelCls}>当前进度({progress}%)</span>
            <input
              type="range"
              min={0}
              max={100}
              value={progress}
              onChange={(e) => setProgress(Number(e.target.value))}
              className="w-full accent-[var(--primary)]"
            />
          </label>
        )}

        <div className="mb-3">
          <span className={labelCls}>优先级</span>
          <div className="flex items-center gap-1">
            {[1, 2, 3].map((n) => (
              <button
                key={n}
                type="button"
                aria-label={`优先级 ${n} 星`}
                onClick={() => setPriority((p) => (p === n ? 0 : n))}
              >
                <Star
                  size={20}
                  className={
                    n <= priority
                      ? "fill-[#F5B82E] text-[#F5B82E]"
                      : "text-[var(--muted-foreground)]"
                  }
                />
              </button>
            ))}
            <span className="ml-1 text-xs text-[var(--muted-foreground)]">
              再点一下取消
            </span>
          </div>
        </div>

        <div className="mb-3">
          <span className={labelCls}>目标周期</span>
          <div className="flex items-center gap-2">
            <input
              type="date"
              aria-label="周期开始"
              value={start}
              onChange={(e) => setStart(e.target.value)}
              className={inputCls}
            />
            <span className="text-xs text-[var(--muted-foreground)]">至</span>
            <input
              type="date"
              aria-label="周期结束"
              value={end}
              onChange={(e) => setEnd(e.target.value)}
              className={inputCls}
            />
          </div>
        </div>

        {error !== null && (
          <p className="mb-3 text-[12px] text-[#E05B8A]">{error}</p>
        )}
        {initial?.body !== undefined && <label className="mb-3 block"><span className={labelCls}>备注</span><textarea value={notes} onChange={e => setNotes(e.target.value)} className={inputCls} /></label>}
        </fieldset>
      </div>
    </Modal>
  );
}
