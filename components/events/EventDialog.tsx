"use client";
import { createEntityId } from "@/lib/identity";

import { useMemo, useRef, useState } from "react";
import { useGoals } from "@/lib/hooks/useGoals";
import { createEventFactWriter, type EventItem } from "@/lib/hooks/useEvents";
import { buildEventFactRequest, parseEventTypes } from "./event-form";
import RecordingForm from "@/components/goals/RecordingForm";

const inputCls =
  "w-full rounded-[10px] border border-[var(--border)] bg-[var(--muted)] px-3 py-2 text-[13.5px] outline-none focus:border-[var(--primary)]";
const labelCls =
  "mb-1 block text-xs font-semibold text-[var(--muted-foreground)]";

/**
 * 事件录入弹窗(spec §5):add 模式传 presetType(目标详情「记一笔」)或留空(全局入口,下拉选类型);
 * update 模式传 event。提交经 createEventFactWriter 持有 operationId,响应丢失可安全重试。
 */
export default function EventDialog({
  presetType,
  goalRel,
  event,
  today,
  onClose,
  onSaved,
}: {
  presetType?: string;
  goalRel?: string;
  event?: EventItem;
  today: string;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const editing = event !== undefined;
  const { goals } = useGoals();
  const typeGroups = useMemo(() => parseEventTypes(goals), [goals]);
  const writer = useRef(createEventFactWriter());
  const [id] = useState(() => event?.id ?? createEntityId("e"));
  const [type, setType] = useState(presetType ?? event?.type ?? "");
  const [title, setTitle] = useState(event?.title ?? "");
  const [start, setStart] = useState(event?.start ?? today);
  const [multiDay, setMultiDay] = useState(event?.end != null && event.end !== event.start);
  const [end, setEnd] = useState(event?.end ?? "");
  const [peopleText, setPeopleText] = useState((event?.people ?? []).join(", "));
  const [note, setNote] = useState(event?.note ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    if (saving) return;
    const request = buildEventFactRequest({
      id, type, title, start, multiDay, end, peopleText, note,
      ...(editing ? { originalStart: event.start } : {}),
    });
    if ("error" in request) {
      setError(request.error);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await writer.current(request, onSaved);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存失败");
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (saving || !editing) return;
    if (!window.confirm(`删除事件「${event.title}」?该操作只删事件记录,不影响日记正文。`)) return;
    setSaving(true);
    setError(null);
    try {
      await writer.current({ action: "delete", id: event.id, date: event.start, fromDate: event.start }, onSaved);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "删除失败");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/30 p-0 sm:items-center sm:p-4"
      onClick={() => !saving && onClose()}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={editing ? "编辑事件" : "记一笔"}
        className="max-h-[85vh] w-full max-w-[440px] overflow-y-auto rounded-t-[20px] bg-[var(--card)] p-5 sm:rounded-[20px]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-center justify-between gap-2">
          <h2 className="text-base font-bold">{editing ? `编辑「${event.title}」` : "记一笔"}</h2>
          <div className="flex shrink-0 gap-2">
            {editing && (
              <button type="button" onClick={remove} disabled={saving} className="px-2 py-2 text-xs text-[#E05B8A]">
                删除
              </button>
            )}
            <button type="button" onClick={onClose} disabled={saving} className="px-2 py-2 text-xs">
              取消
            </button>
            {(!goalRel || editing) && <button
              type="button"
              onClick={save}
              disabled={saving}
              className="rounded-full bg-[var(--primary)] px-4 py-2 text-xs font-semibold text-white disabled:opacity-50"
            >
              {saving ? "保存中…" : "保存"}
            </button>}
          </div>
        </div>
        {goalRel && !editing ? <RecordingForm goalRel={goalRel} today={today} presetType={presetType} onBusyChange={setSaving} onSaved={async () => { await onSaved(); onClose(); }} /> : <fieldset disabled={saving}>
          {presetType === undefined && !editing && (
            <label className="mb-3 block">
              <span className={labelCls}>事件类型</span>
              <select value={type} onChange={(e) => setType(e.target.value)} className={inputCls}>
                <option value="">选择事件类型…</option>
                {typeGroups.map((g) => (
                  <optgroup key={g.category} label={g.category}>
                    {g.types.map((t) => (
                      <option key={t} value={t}>{t}</option>
                    ))}
                  </optgroup>
                ))}
              </select>
              {typeGroups.length === 0 && (
                <p className="mt-1 text-[11px] text-[var(--muted-foreground)]">
                  还没有目标声明事件类型;可先在目标表单里添加 event 来源。
                </p>
              )}
            </label>
          )}
          <label className="mb-3 block">
            <span className={labelCls}>标题</span>
            <input
              autoFocus
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="如:川西自驾、和 XX 吃火锅"
              className={inputCls}
            />
          </label>
          <div className="mb-3 flex items-end gap-2">
            <label className="min-w-0 flex-1">
              <span className={labelCls}>开始日期</span>
              <input type="date" value={start} onChange={(e) => setStart(e.target.value)} className={inputCls} />
            </label>
            <label className="flex items-center gap-1 pb-2 text-xs">
              <input type="checkbox" checked={multiDay} onChange={(e) => setMultiDay(e.target.checked)} />
              多日
            </label>
            {multiDay && (
              <label className="min-w-0 flex-1">
                <span className={labelCls}>结束日期</span>
                <input type="date" value={end} onChange={(e) => setEnd(e.target.value)} className={inputCls} />
              </label>
            )}
          </div>
          <label className="mb-3 block">
            <span className={labelCls}>和谁(可选,逗号分隔)</span>
            <input
              value={peopleText}
              onChange={(e) => setPeopleText(e.target.value)}
              placeholder="如:张三, 李四"
              className={inputCls}
            />
          </label>
          <label className="mb-3 block">
            <span className={labelCls}>备注(可选;长文游记写日记正文)</span>
            <textarea value={note} onChange={(e) => setNote(e.target.value)} className={inputCls} />
          </label>
          {error !== null && <p role="alert" className="mb-2 text-[12px] text-[#E05B8A]">{error}</p>}
        </fieldset>}
      </div>
    </div>
  );
}
