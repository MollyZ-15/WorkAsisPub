"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import type { TaskPlan } from "@/lib/taskbook/types";
import type { GoalOption } from "@/lib/hooks/useGoals";
import RecordingForm from "@/components/goals/RecordingForm";
import DialogHeader, { dialogAction } from "@/components/ui/DialogHeader";
import Modal from "@/components/ui/Modal";
import ScheduleFields, { toSchedule, type ScheduleFieldsValue } from "./ScheduleFields";
import dayjs from "dayjs";

interface EventCalendar {
  url: string;
  displayName: string;
  kind: string;
}

export default function PlanDialog({
  plan,
  onClose,
  onSave,
  synced,
  onSyncChange,
  onDelete,
  hasChildren = false,
  draftKey,
  ancestry,
  creating = false,
  quantity: quantityProp = false,
  quantityUnit = "",
  quantityUnits,
  goals = [],
  onRecordSaved,
}: {
  plan: TaskPlan;
  onClose: () => void;
  onSave: (plan: TaskPlan) => Promise<void>;
  /** 传入表示该计划已持久化:true=已与苹果同步,false=可发起同步;undefined(新建)不显示同步区。 */
  synced?: boolean;
  onSyncChange?: () => Promise<unknown>;
  onDelete?: () => Promise<void>;
  hasChildren?: boolean;
  draftKey?: string;
  ancestry?: ReactNode;
  creating?: boolean;
  quantity?: boolean;
  quantityUnit?: string;
  quantityUnits?: Readonly<Record<string, string>>;
  goals?: GoalOption[];
  onRecordSaved?: () => Promise<void>;
}) {
  const headingId = useId();
  const taskFormId = useId();
  const notesInput = useRef<HTMLTextAreaElement>(null);
  const [draft, setDraft] = useState(plan);
  const ddl = !creating && plan.ddl === true;
  const [mode, setMode] = useState<"task" | "record">("task");
  const [recordOpened, setRecordOpened] = useState(false);
  const [recordBusy, setRecordBusy] = useState(false);
  const [recordActions, setRecordActions] = useState<HTMLDivElement | null>(null);
  const goalChanged = draft.goal?.rel !== plan.goal?.rel;
  // 编辑弹窗需一直可改关联目标（配合保存时把 goal 写回）；仅在新建且无可选目标时隐藏。
  const hasGoalOptions = !creating || goals.length > 0 || !!draft.goal;
  // 关联目标可切换：编辑已有任务时，未变更目标沿用冻结单位（quantityProp）；
  // 变更目标后按草稿所选目标显示数量区，单位跟随新目标。
  const quantity = draft.parentId === null && (creating || goalChanged ? goals.find(g => g.rel === draft.goal?.rel)?.metric?.source.startsWith("quantity:") : quantityProp);
  const amountUnit = (creating || goalChanged) && quantityUnits ? quantityUnits[draft.goal?.rel ?? ""] ?? "" : quantityUnit;
  const [amount, setAmount] = useState(plan.amount?.toString() ?? "");
  const [quantityDate, setQuantityDate] = useState(plan.quantityDate ?? "");
  // 排期三字段一起进 ScheduleFieldsValue：分开的三个 state 无法区分
  // 「结束日期没填」与「填了同一天」，草稿恢复与脏检查都要靠这个区别。
  const [scheduleFields, setScheduleFields] = useState<ScheduleFieldsValue>({
    precision: plan.schedule.precision,
    start: plan.schedule.precision === "none" ? "" : plan.schedule.start,
    end:
      plan.schedule.precision === "none" ? "" : plan.schedule.end,
  });
  const [restored, setRestored] = useState(false);
  const [storageError, setStorageError] = useState(false);
  const storageKey = draftKey ?? `taskbook:draft:${plan.id}`;
  useEffect(() => {
    try {
      const saved = sessionStorage.getItem(storageKey);
      if (saved) {
        const value = JSON.parse(saved);
        if (typeof value.title === "string" && typeof value.notes === "string" &&
            typeof value.start === "string" && typeof value.end === "string" &&
            ["none", "month", "day"].includes(value.precision)) {
           // Restore the external session draft before enabling persistence.
           // eslint-disable-next-line react-hooks/set-state-in-effect
           setDraft({ ...plan, ...(creating && typeof value.id === "string" ? { id: value.id } : {}), ...(creating && !plan.parentId && value.goal !== undefined ? { goal: value.goal } : {}), title: value.title, notes: value.notes });
          setScheduleFields({ precision: value.precision, start: value.start, end: value.end });
          if (typeof value.amount === "string") setAmount(value.amount);
          if (typeof value.quantityDate === "string") setQuantityDate(value.quantityDate);
        }
      }
    } catch { setStorageError(true); }
    setRestored(true);
  }, [storageKey, plan, creating]);
  useEffect(() => {
    if (!restored) return;
    try {
      sessionStorage.setItem(storageKey, JSON.stringify({ id: draft.id, goal: draft.goal, title: draft.title, notes: draft.notes, precision: scheduleFields.precision, start: scheduleFields.start, end: scheduleFields.end, amount, quantityDate }));
    // Surface browser storage failures without losing the in-memory draft.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    } catch { setStorageError(true); }
  }, [restored, storageKey, draft, scheduleFields, amount, quantityDate]);
  function clearDraft() {
    try { sessionStorage.removeItem(storageKey); } catch { /* Optional session storage. */ }
  }
  function closeEditor() {
    if (recordBusy) return;
    if (mode === "record") { cancelEditor(); return; }
    if (recordOpened && !window.confirm("关闭记录编辑？未保存的记录内容将丢失。")) return;
    if (!storageError || window.confirm("草稿存储不可用，关闭将丢失未保存内容。仍要关闭？")) onClose();
  }
  function cancelEditor() {
    if (busy || syncBusy || recordBusy) return;
    const dirty = recordOpened || draft.title !== plan.title || draft.notes !== plan.notes ||
      draft.goal?.rel !== plan.goal?.rel || amount !== (plan.amount?.toString() ?? "") ||
      quantityDate !== (plan.quantityDate ?? "") ||
      scheduleFields.precision !== plan.schedule.precision ||
      scheduleFields.start !== (plan.schedule.precision === "none" ? "" : plan.schedule.start) ||
      scheduleFields.end !== (plan.schedule.precision === "none" ? "" : plan.schedule.end);
    if (mode !== "record" && dirty && !window.confirm("取消并放弃当前未保存的修改？当前草稿也将清除。")) return;
    try { sessionStorage.removeItem(storageKey); }
    catch { setStorageError(true); setError("无法清除草稿，请重试。当前编辑已保留。"); return; }
    onClose();
  }
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [calendars, setCalendars] = useState<EventCalendar[] | null>(null);
  const [calendarUrl, setCalendarUrl] = useState("");
  const [startTime, setStartTime] = useState("09:00");
  const [duration, setDuration] = useState(60);
  const [syncBusy, setSyncBusy] = useState(false);
  const [syncError, setSyncError] = useState("");
  useEffect(() => {
    const field = notesInput.current;
    if (field) { field.style.height = "auto"; field.style.height = `${field.scrollHeight}px`; }
  }, [draft.notes, mode]);
  useEffect(() => {
    if (synced !== false) return;
    const controller = new AbortController();
    void fetch("/api/caldav", { cache: "no-store", signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) throw new Error();
        const data = (await res.json()) as { collections: EventCalendar[] | null };
        const events = (data.collections ?? []).filter((c) => c.kind === "event");
        setCalendars(events);
        setCalendarUrl((current) => current || events[0]?.url || "");
      })
      .catch(() => {
        if (!controller.signal.aborted) setCalendars([]);
      });
    return () => controller.abort();
  }, [synced]);
  async function syncToCalendar() {
    if (syncBusy || busy) return;
    setSyncBusy(true);
    setSyncError("");
    try {
      const res = await fetch("/api/caldav", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "linkItem",
          planId: plan.id,
          target: "event",
          collectionUrl: calendarUrl || undefined,
          startTime,
          durationMinutes: duration,
        }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        setSyncError(body?.error ?? "同步失败,请稍后再试。");
        return;
      }
      await onSyncChange?.();
    } catch (err) {
      setSyncError(err instanceof Error ? err.message : "同步失败，请重试。");
    } finally {
      setSyncBusy(false);
    }
  }
  const input =
    "min-w-0 w-full rounded-lg border border-[var(--border)] bg-transparent px-2.5 py-[7px] text-base font-normal md:text-xs focus-visible:outline-2 focus-visible:outline-[var(--primary)]";
  const deleteButton = onDelete && (
    <button type="button"
      className={dialogAction.danger}
      disabled={busy || syncBusy || hasChildren}
      onClick={async () => {
        if (busy || syncBusy || hasChildren || !window.confirm(`删除「${plan.title}」？删除后不可恢复。${synced || plan.origin === "apple" ? "苹果端对应事项也将删除。" : ""}`)) return;
        setBusy(true); setError("");
        try { await onDelete(); clearDraft(); onClose(); }
        catch (err) { setError(err instanceof Error ? err.message : "删除失败，草稿已保留"); }
        finally { setBusy(false); }
      }}>删除计划</button>
  );
  const deleteHint = onDelete && hasChildren && (
    <p className="text-xs text-[var(--muted-foreground)]">包含子计划，不能删除。请先逐条处理子计划，不会连带删除。</p>
  );
  return (
    <Modal
      labelledBy={headingId}
      wide
      closeOnBackdrop={false}
      returnFocusTo="dialog[data-day-sheet] button"
      onCancel={() => {
        if (!busy && !syncBusy) closeEditor();
      }}
    >
      <DialogHeader id={headingId} title={creating ? "新增" : "编辑"}>
        {deleteButton}
        {mode === "task" ? <>
          <button type="button" disabled={busy || syncBusy || recordBusy} onClick={cancelEditor} className={dialogAction.neutral}>取消</button>
          <button type="submit" form={taskFormId} disabled={busy || syncBusy} className={dialogAction.primary}>{busy ? "保存中…" : creating ? "创建任务" : "保存任务"}</button>
        </> : <div className="contents" ref={setRecordActions} />}
      </DialogHeader>
      <div className="grid gap-3 p-4 text-xs md:gap-3.5 md:p-5">
      {creating && !plan.parentId && <nav aria-label="新增类型" className="flex gap-1 rounded-[10px] bg-[var(--muted)] p-1">{(["task", "record"] as const).map(value => <button key={value} type="button" aria-pressed={mode === value} disabled={busy || recordBusy} onClick={() => { setMode(value); if (value === "record") setRecordOpened(true); }} className={`min-h-8 flex-1 rounded-lg border border-[var(--border)] px-2.5 py-1 ${mode === value ? "bg-[var(--card)] font-semibold" : ""}`}>{value === "task" ? "任务" : "记录"}</button>)}</nav>}
      <div hidden={mode !== "record"}>
        {creating && !plan.parentId && <RecordingForm independent goals={goals} presentation="dialog" actionsTarget={recordActions} onCancel={cancelEditor} active={mode === "record"} associationValue={draft.goal?.rel ?? ""} onAssociationChange={rel => { const goal = goals.find(g => g.rel === rel); setDraft(current => ({ ...current, goal: goal ? { rel: goal.rel, ...(goal.taskbookGoalId ? { id: goal.taskbookGoalId } : {}) } : null })); }} textValue={draft.notes} onTextChange={notes => setDraft(current => ({ ...current, notes }))} initialDate={scheduleFields.start && scheduleFields.start <= dayjs().format("YYYY-MM-DD") ? scheduleFields.start : dayjs().format("YYYY-MM-DD")} onBusyChange={setRecordBusy} onSaved={async () => { await onRecordSaved?.(); clearDraft(); onClose(); }} />}
      </div>
      <form id={taskFormId} hidden={mode !== "task"}
        onSubmit={async (e) => {
          e.preventDefault();
          if (busy || syncBusy || recordBusy) return;
          if (quantity && (!amount.trim() || !Number.isFinite(Number(amount)) || Number(amount) < 0)) {
            setError("请输入有效的非负数量（可以为 0）");
            return;
          }
          if (!creating && goalChanged && quantityProp && draft.contribution && amount.trim() === "") {
            setError("该任务已有数量贡献。变更关联目标会删除原数量记录，请在下方数量输入框填写 0 确认，或输入新数量。");
            return;
          }
          if (
            !draft.title.trim() ||
            (ddl && (!scheduleFields.start || scheduleFields.precision !== "day")) ||
            (scheduleFields.end && (!scheduleFields.start || scheduleFields.end < scheduleFields.start))
          ) {
            setError("请输入名称和有效的开始、结束范围");
            return;
          }
          if (recordOpened && !window.confirm("创建任务将关闭编辑器，未保存的记录日期和测量数值将丢失。仍要创建任务？")) return;
          setBusy(true);
          setError("");
          try {
            await onSave({
              ...draft,
              ...(quantity ? { amount: Number(amount) } : {}),
              ...(quantity && quantityDate ? { quantityDate } : {}),
              title: draft.title.trim(),
              ddl,
              schedule: toSchedule(scheduleFields),
            });
            clearDraft();
            onClose();
          } catch (err) {
            setError(
              err instanceof Error ? err.message : "保存失败，草稿已保留",
            );
          } finally {
            setBusy(false);
          }
        }}
      >
        <fieldset disabled={busy || syncBusy} className="grid min-w-0 gap-3 md:gap-3.5">
          {deleteHint}
          {storageError && <p role="alert" className="text-sm text-red-600">草稿存储不可用。请先保存；关闭、刷新或离开页面可能丢失输入。层级跳转暂不可用。</p>}
          {ancestry && <fieldset disabled={busy || syncBusy || storageError}>{ancestry}</fieldset>}
          {error && (
            <p role="alert" className="text-sm text-red-600">
              {error}
            </p>
          )}
          <label className="grid gap-1.5">
            任务名称
            <input data-dialog-focus required value={draft.title} onChange={e => setDraft({ ...draft, title: e.target.value })} placeholder="下一步要做什么？" className={input} />
          </label>
          <ScheduleFields
            value={scheduleFields}
            onChange={setScheduleFields}
            requiredStart={ddl}
            name="plan-schedule"
          />
          {hasGoalOptions && <label className="grid gap-1.5">关联目标
            <select aria-label="关联目标" value={draft.goal?.rel ?? ""} disabled={!!plan.parentId} onChange={event => { const goal = goals.find(g => g.rel === event.target.value); setDraft({ ...draft, goal: goal ? { rel: goal.rel, ...(goal.taskbookGoalId ? { id: goal.taskbookGoalId } : {}) } : null }); }} className={input}>
              <option value="">无目标</option>
              {draft.goal && !goals.some(g => g.rel === draft.goal?.rel) && <option value={draft.goal.rel}>{draft.goal.rel}</option>}
              {goals.map(goal => <option key={goal.rel} value={goal.rel}>{goal.title}</option>)}
            </select>
          </label>}
          {quantity && <label className="grid gap-1.5">数量（必填，可为 0）
            <span className="flex items-center gap-2"><input aria-label="任务数量" type="number" min="0" step="any" required value={amount} onChange={e => setAmount(e.target.value)} className={`${input} flex-1`} /><span className="whitespace-nowrap">{amountUnit}</span></span>
          </label>}
          {!creating && goalChanged && quantityProp && draft.contribution && (
            <label className="grid gap-1.5 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
              原数量 {plan.amount ?? 0} {quantityUnit} 将随关联目标变更转入新目标；填写 0 则删除该数量记录。
              <span className="flex items-center gap-2"><input aria-label="数量确认" type="number" min="0" step="any" value={amount} onChange={e => setAmount(e.target.value)} className={`${input} flex-1 bg-white`} /><span className="whitespace-nowrap">{quantityUnit}</span></span>
            </label>
          )}
          {quantity && <label className="grid gap-1.5">数量归属日期（历史补录时填写）
            <input aria-label="数量归属日期" type="date" required={!!plan.quantityDate} max={dayjs().format("YYYY-MM-DD")} value={quantityDate} onChange={e => setQuantityDate(e.target.value)} className={input} />
            <span className="text-[var(--muted-foreground)]">留空按完成日期计入。历史金额可一次填写，无需按月拆分；保存后勾选完成才计入进度。FIRE 同步目标仅允许目标周期内、接管开始日前的历史数量，排期日期不作为数量归属日期。</span>
          </label>}
          <label className="grid gap-1.5">备注（可选）
            <textarea ref={notesInput} rows={1} value={draft.notes} onChange={e => setDraft({ ...draft, notes: e.target.value })} placeholder="记下过程、感受或下一步" className={`${input} resize-none overflow-hidden leading-normal`} />
          </label>
          {synced === true && (
            <p className="text-xs text-[var(--muted-foreground)]">已与苹果日历同步。</p>
          )}
          {synced === false && (
            <details className="rounded-xl border border-[var(--border)] p-3">
              <summary className="cursor-pointer text-sm">同步到日历…</summary>
              <div className="mt-3 space-y-3 text-sm">
                <p className="text-xs text-[var(--muted-foreground)]">同步前请先保存修改。</p>
                {plan.schedule.precision !== "day" ? (
                  <p className="text-xs text-[var(--muted-foreground)]">
                    仅排期精确到日期的计划可同步为日历事件。
                  </p>
                ) : calendars === null ? (
                  <p className="text-xs text-[var(--muted-foreground)]">正在读取日历列表…</p>
                ) : calendars.length === 0 ? (
                  <p className="text-xs text-[var(--muted-foreground)]">
                    请先在设置中连接苹果日历并勾选日历。
                  </p>
                ) : (
                  <>
                    <label className="block text-xs">
                      开始时间
                      <input
                        type="time"
                        value={startTime}
                        onChange={(e) => setStartTime(e.target.value)}
                        className={input}
                      />
                    </label>
                    <label className="block text-xs">
                      时长(分钟)
                      <input
                        type="number"
                        min={5}
                        step={5}
                        value={duration}
                        onChange={(e) => setDuration(Math.max(5, Number(e.target.value) || 60))}
                        className={input}
                      />
                    </label>
                    <label className="block text-xs">
                      目标日历
                      <select
                        value={calendarUrl}
                        onChange={(e) => setCalendarUrl(e.target.value)}
                        className={input}
                      >
                        {calendars.map((c) => (
                          <option key={c.url} value={c.url}>
                            {c.displayName}
                          </option>
                        ))}
                      </select>
                    </label>
                    {syncError && (
                      <p role="alert" className="text-xs text-red-600">
                        {syncError}
                      </p>
                    )}
                    <button
                      type="button"
                      disabled={busy || syncBusy || !startTime || !calendarUrl}
                      onClick={() => void syncToCalendar()}
                      className="rounded-lg bg-[var(--primary)] px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-40"
                    >
                      {syncBusy ? "同步中…" : "同步到日历"}
                    </button>
                  </>
                )}
              </div>
            </details>
          )}
        </fieldset>
      </form>
      </div>
    </Modal>
  );
}
