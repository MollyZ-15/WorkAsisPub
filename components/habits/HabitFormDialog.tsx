"use client";

import { useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useSWRConfig } from "swr";
import { refreshTaskbook } from "@/lib/hooks/refreshTaskbook";
import clsx from "clsx";
import type { HabitDefPayload } from "@/lib/hooks/useHabits";
import type { HabitFreq } from "@/lib/habits/definitions";
import IconPicker from "./IconPicker";
import { DEFAULT_ICON_TINT } from "@/components/ui/tints";
import DialogHeader, { dialogAction } from "@/components/ui/DialogHeader";
import Modal from "@/components/ui/Modal";

type FreqKind = "daily" | "weekly" | "weekdays" | "monthly" | "monthdays";

/** 表单初始值的最小形状(HabitViewItem 与详情视图都满足)。 */
export interface HabitFormInitial {
  id: string;
  name: string;
  icon?: string;
  iconTint?: string;
  freq?: HabitFreq;
  weekdays?: number[];
  monthdays?: number[];
  promptForNote?: boolean;
  archived?: boolean;
}

function freqToState(freq: HabitFreq): { kind: FreqKind; count: number; days?: number[] } {
  if (freq === "daily") return { kind: "daily", count: 1 };
  if (typeof freq === "number") return { kind: "weekly", count: freq };
  if (freq.type === "weekly") return { kind: "weekly", count: freq.count ?? 1 };
  if (freq.type === "monthly") return { kind: "monthly", count: freq.count ?? 1 };
  return { kind: "daily", count: 1 };
}

const FREQ_LABELS: Record<FreqKind, string> = {
  daily: "每天",
  weekly: "每周 N 次",
  weekdays: "固定周几",
  monthly: "每月 N 次",
  monthdays: "每月几号",
};

export default function HabitFormDialog({
  initial,
  onClose,
  onSave,
}: {
  /** 编辑时传入现有习惯;新建为 undefined */
  initial?: HabitFormInitial;
  onClose: () => void;
  onSave: (payload: HabitDefPayload & { operationId?: string }, editName?: string) => Promise<unknown>;
}) {
  const editing = initial !== undefined;
  const headingId = useId();
  const lock = useRef(false);
  const router = useRouter();
  const { mutate } = useSWRConfig();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteStarted, setDeleteStarted] = useState(false);
  const [name, setName] = useState(initial?.name ?? "");
  const [icon, setIcon] = useState(initial?.icon ?? "circle-check");
  const [iconTint, setIconTint] = useState(initial?.iconTint ?? DEFAULT_ICON_TINT);
  const [freq, setFreq] = useState(() =>
    initial?.weekdays?.length ? { kind: "weekdays" as FreqKind, count: 1, days: initial.weekdays }
      : initial?.monthdays?.length ? { kind: "monthdays" as FreqKind, count: 1, days: initial.monthdays }
      : freqToState(initial?.freq ?? "daily")
  );
  const [promptForNote, setPromptForNote] = useState(initial?.promptForNote ?? editing);
  const [promptChanged, setPromptChanged] = useState(false);
  const [freqChanged, setFreqChanged] = useState(false);
  const [operationId] = useState(() => crypto.randomUUID());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const dirty = name !== (initial?.name ?? "") || icon !== (initial?.icon ?? "circle-check") ||
    iconTint !== (initial?.iconTint ?? DEFAULT_ICON_TINT) || freqChanged || promptChanged;
  const close = () => {
    if (!lock.current && (!dirty || window.confirm("放弃尚未保存的习惯修改？"))) onClose();
  };
  async function changeArchived() {
    if (!initial || lock.current || confirmDelete || deleteStarted) return;
    const archived = !initial.archived;
    if ((archived || dirty) && !window.confirm(
      archived
        ? dirty ? "归档将放弃未保存的修改，并暂停日常打卡。确定归档？" : "归档后暂停日常打卡，历史记录保留。确定归档？"
        : "恢复追踪将放弃未保存的修改。继续？",
    )) return;
    lock.current = true;
    setSaving(true);
    setError(null);
    try {
      await onSave({ archived, expected: { archived: initial.archived ? true : null } }, initial.id);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "习惯更新失败，请重试");
    } finally {
      lock.current = false;
      setSaving(false);
    }
  }
  const remove = async () => {
    if (!initial || lock.current) return;
    lock.current = true;
    setDeleting(true);
    setDeleteStarted(true);
    setError(null);
    try {
      const res = await fetch(`/api/habits/definitions/${encodeURIComponent(initial.id)}`, { method: "DELETE" });
      if (!res.ok) {
        if (res.status >= 400 && res.status < 500) setDeleteStarted(false);
        const body = await res.json().catch(() => null);
        throw new Error(body?.error ?? `删除失败: ${res.status}`);
      }
      await refreshTaskbook(mutate, () => router.refresh());
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "删除失败，请重试删除");
    } finally {
      lock.current = false;
      setDeleting(false);
    }
  };

  const save = async () => {
    if (lock.current || deleteStarted) return;
    if (name.trim() === "") {
      setError("名称不能为空");
      return;
    }
    if ((freq.kind === "weekdays" || freq.kind === "monthdays") && !freq.days?.length) {
      setError("请至少选择一个日期");
      return;
    }
    if ((freq.kind === "weekly" || freq.kind === "monthly") &&
      (!Number.isInteger(freq.count) || freq.count < 1 || freq.count > (freq.kind === "weekly" ? 7 : 31))) {
      setError(freq.kind === "weekly" ? "每周次数须为 1-7 的整数" : "每月次数须为 1-31 的整数");
      return;
    }
    lock.current = true;
    setSaving(true);
    setError(null);
    try {
      const payload: HabitDefPayload = {
        name: name.trim(),
        icon,
        iconTint,
        ...(editing && !freqChanged ? {} :
          freq.kind === "weekdays" ? { weekdays: freq.days } :
          freq.kind === "monthdays" ? { monthdays: freq.days } :
          { freq: freq.kind === "daily" ? "daily" : { type: freq.kind, count: freq.count } }),
        // 目标关联在目标编辑表单声明(spec §9),习惯表单不再设关联字段
        ...(!editing || promptChanged ? { promptForNote } : {}),
      };
      if (editing) {
        const expected = Object.fromEntries(Object.keys(payload).map(key => [key, initial[key as keyof HabitFormInitial] ?? null]));
        if (freqChanged) {
          for (const key of ["freq", "weekdays", "monthdays"] as const) expected[key] = initial[key] ?? null;
          // View APIs use daily as a display fallback even when fixed definitions have no freq.
          if (initial.weekdays?.length || initial.monthdays?.length) expected.freq = null;
        }
        await onSave({ ...payload, operationId, expected }, initial.id);
      } else {
        await onSave({ name: name.trim(), ...payload, operationId });
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存失败");
    } finally {
      lock.current = false;
      setSaving(false);
    }
  };

  return (
    <Modal labelledBy={headingId} onCancel={close}>
      <DialogHeader id={headingId} title={editing ? `编辑「${initial.name}」` : "新建习惯"}>
        {editing && <button type="button" disabled={saving || deleting || confirmDelete || deleteStarted} className={dialogAction.neutral} onClick={changeArchived}>{initial.archived ? "恢复追踪" : "归档"}</button>}
        {editing && <button type="button" disabled={saving || deleting || confirmDelete} onClick={() => setConfirmDelete(true)} className={dialogAction.danger}>删除习惯</button>}
        <button type="button" disabled={saving || deleting} onClick={close} className={dialogAction.neutral}>取消</button>
        <button type="button" onClick={save} disabled={saving || deleting || confirmDelete || deleteStarted} className={dialogAction.primary}>{saving ? "保存中…" : "保存"}</button>
      </DialogHeader>
      <div className="p-5">
        {editing && confirmDelete && <div className="mb-4 border-b border-[var(--border)] pb-3">
          <p className="text-xs text-[var(--muted-foreground)]">删除后不再追踪，历史记录和目标贡献保留。不能恢复，但可纠正已有日期。</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" disabled={deleting || deleteStarted} onClick={() => setConfirmDelete(false)} className={dialogAction.neutral}>保留习惯</button>
            <button type="button" disabled={saving || deleting} onClick={() => void remove()} className={dialogAction.danger}>{deleting ? "删除中…" : "确认删除（历史记录保留）"}</button>
          </div>
          {deleteStarted && !deleting && <p className="mt-2 text-xs">删除结果或刷新未确认，请重试删除；表单草稿仍保留。</p>}
        </div>}
        {error !== null && <p role="alert" className="mb-3 text-xs text-red-600">{error}</p>}
        <fieldset disabled={saving || deleting || deleteStarted}>
        {(
          <label className="mb-3 block">
            <span className="mb-1 block text-xs font-semibold text-[var(--muted-foreground)]">
              名称
            </span>
            <input
              data-dialog-focus
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="如:运动、画画、背单词"
              className="w-full rounded-[10px] border border-[var(--border)] bg-[var(--muted)] px-3 py-2 text-[13.5px] outline-none focus:border-[var(--primary)]"
            />
          </label>
        )}

        <div className="mb-3">
          <span className="mb-1 block text-xs font-semibold text-[var(--muted-foreground)]">
            图标
          </span>
          <IconPicker value={icon} suggestFor={name} onChange={setIcon} tint={iconTint} onTintChange={setIconTint} />
        </div>

        <div className="mb-3">
          <span className="mb-1 block text-xs font-semibold text-[var(--muted-foreground)]">
            频次
          </span>
          <div className="flex flex-wrap items-center gap-2">
            {(Object.keys(FREQ_LABELS) as FreqKind[]).map((k) => (
              <button
                key={k}
                type="button"
                aria-pressed={freq.kind === k}
                onClick={() => { if (freq.kind !== k) { setFreqChanged(true); setFreq({ kind: k, count: 1, days: [] }); } }}
                className={clsx(
                  "rounded-full px-3.5 py-1.5 text-xs font-semibold",
                  freq.kind === k
                    ? "bg-[var(--primary)] text-white"
                    : "bg-[var(--muted)] text-[var(--muted-foreground)]"
                )}
              >
                {FREQ_LABELS[k]}
              </button>
            ))}
            {(freq.kind === "weekly" || freq.kind === "monthly") && (
              <span className="flex items-center gap-1 text-[13px]">
                <input
                  type="number"
                  aria-label="次数"
                  min={1}
                  max={freq.kind === "weekly" ? 7 : 31}
                  value={freq.count}
                  onChange={(e) => { setFreqChanged(true);
                    setFreq((f) => ({
                      ...f,
                      count: Number(e.target.value),
                    }));
                  }}
                  className="w-14 rounded-[8px] border border-[var(--border)] bg-[var(--muted)] px-2 py-1 text-center outline-none focus:border-[var(--primary)]"
                />
                次
              </span>
            )}
          </div>
          {(freq.kind === "weekdays" || freq.kind === "monthdays") && (
            <div className="mt-3">
              {freq.kind === "weekdays" && <button type="button" className="mb-2 rounded-full bg-[var(--muted)] px-3 py-2 text-xs" onClick={() => { setFreqChanged(true); setFreq({ kind: "weekdays", count: 1, days: [0, 1, 2, 3, 4] }); }}>工作日</button>}
              <div className="grid grid-cols-7 gap-1">
                {Array.from({ length: freq.kind === "weekdays" ? 7 : 31 }, (_, i) => {
                  const day = freq.kind === "weekdays" ? i : i + 1;
                  const label = freq.kind === "weekdays" ? `周${["一", "二", "三", "四", "五", "六", "日"][i]}` : `每月${day}号`;
                  const selected = freq.days?.includes(day) ?? false;
                  return <button key={day} type="button" aria-label={label} aria-pressed={selected}
                    className={clsx("min-h-11 rounded-[8px] text-xs", selected ? "bg-[var(--primary)] text-white" : "bg-[var(--muted)] text-[var(--muted-foreground)]")}
                    onClick={() => { setFreqChanged(true); setFreq(f => ({ ...f, days: selected ? f.days?.filter(d => d !== day) : [...(f.days ?? []), day].sort((a, b) => a - b) })); }}>
                    {freq.kind === "weekdays" ? label : day}
                  </button>;
                })}
              </div>
              {freq.kind === "monthdays" && <p className="mt-2 text-xs text-[var(--muted-foreground)]">当月没有的日期按当月最后一天执行。</p>}
            </div>
          )}
        </div>

        <label className="mb-4 flex cursor-pointer items-start gap-3 rounded-[10px] bg-[var(--muted)] p-3">
          <input
            type="checkbox"
            checked={promptForNote}
            onChange={(e) => { setPromptChanged(true); setPromptForNote(e.target.checked); }}
            disabled={saving}
            className="mt-0.5 size-4 shrink-0 accent-[var(--primary)]"
          />
          <span>
            <span className="block text-[13px] font-semibold">首页打卡后提示填写记录</span>
            <span className="mt-1 block text-xs text-[var(--muted-foreground)]">
              记录可跳过；关闭后直接完成打卡，不弹出记录窗口。
            </span>
          </span>
        </label>

        </fieldset>
      </div>
    </Modal>
  );
}
