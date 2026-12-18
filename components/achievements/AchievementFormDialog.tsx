"use client";

import { useId, useRef, useState } from "react";
import dayjs from "dayjs";
import useSWR from "swr";
import type { AchievementPayload } from "@/lib/hooks/useAchievements";
import { useAchievementDefaultColor } from "@/lib/hooks/useAchievements";
import { useGoals } from "@/lib/hooks/useGoals";
import type { Domain } from "@/lib/mode";
import type { HabitViewItem } from "@/lib/hooks/useHabits";
import { type ImageInput, textImage } from "@/lib/achievements/image";
import ImageEditor from "./ImageEditor";
import DialogHeader, { dialogAction } from "@/components/ui/DialogHeader";
import Modal from "@/components/ui/Modal";

/** 手动添加成就对话框。关联习惯从打卡接口拉现有习惯;关联目标支持选择当前域目标或手动填写。 */
export default function AchievementFormDialog({
  onClose,
  onSave,
  domain = "life",
}: {
  domain?: Domain;
  onClose: () => void;
  onSave: (payload: AchievementPayload) => Promise<void>;
}) {
  const [title, setTitle] = useState("");
  const { data: colorData, error: colorError } = useAchievementDefaultColor();
  const [image, setImage] = useState<ImageInput | null>(null);
  const [date, setDate] = useState(dayjs().format("YYYY-MM-DD"));
  const [note, setNote] = useState("");
  const [habit, setHabit] = useState("");
  const [goal, setGoal] = useState("");
  const [goalSelection, setGoalSelection] = useState("");
  const { goals, error: goalsError, isLoading: goalsLoading } = useGoals(domain);
  const linkedGoal = goalSelection === "custom"
    ? goal.trim()
    : goals.find((item) => item.rel === goalSelection)?.title ?? "";
  const [saving, setSaving] = useState(false);
  const [readingImage, setReadingImage] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const headingId = useId();
  const writeLock = useRef(false);

  const { data: habitsData } = useSWR<{ habits: HabitViewItem[] }>(
    `/api/habits?date=${dayjs().format("YYYY-MM-DD")}`,
    async (url: string) => {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`请求失败: ${res.status}`);
      return (await res.json()) as { habits: HabitViewItem[] };
    },
  );
  const habits = habitsData?.habits ?? [];

  const close = () => {
    const dirty = title || note || habit || goalSelection || image || date !== dayjs().format("YYYY-MM-DD");
    if (!writeLock.current && !readingImage && (!dirty || window.confirm("放弃尚未保存的成就？"))) onClose();
  };

  const save = async () => {
    if (writeLock.current || readingImage || !colorData) return;
    if (title.trim() === "") {
      setError("标题不能为空");
      return;
    }
    writeLock.current = true;
    setSaving(true);
    setError(null);
    try {
      await onSave({
        image:
          image?.mode === "photo"
            ? image
            : textImage(title, note, image?.color),
        title: title.trim(),
        date,
        note,
        ...(habit !== "" ? { habit } : {}),
        ...(linkedGoal !== "" ? { goal: linkedGoal } : {}),
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存失败");
    } finally {
      writeLock.current = false;
      setSaving(false);
    }
  };

  return (
    <Modal labelledBy={headingId} onCancel={close} mobileSheet>
      <DialogHeader id={headingId} title="添加成就">
        <button type="button" onClick={close} disabled={saving || readingImage} className={dialogAction.neutral}>取消</button>
        <button type="button" onClick={save} disabled={saving || readingImage || !colorData} className={dialogAction.primary}>{saving ? "保存中…" : "上墙"}</button>
      </DialogHeader>
      <div className="p-5">
        {error !== null && <p role="alert" className="mb-3 text-xs text-red-600">{error}</p>}
        <label className="mb-3 block">
          <span className="mb-1 block text-xs font-semibold text-[var(--muted-foreground)]">
            标题
          </span>
          <input
            data-dialog-focus
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="如:跑完第一个10公里"
            className="w-full rounded-[10px] border border-[var(--border)] bg-[var(--muted)] px-3 py-2 text-[13.5px] outline-none focus:border-[var(--primary)]"
          />
        </label>

        <label className="mb-3 block">
          <span className="mb-1 block text-xs font-semibold text-[var(--muted-foreground)]">
            日期
          </span>
          <input
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            className="w-full rounded-[10px] border border-[var(--border)] bg-[var(--muted)] px-3 py-2 text-[13.5px] outline-none focus:border-[var(--primary)]"
          />
        </label>

        <label className="mb-3 block">
          <span className="mb-1 block text-xs font-semibold text-[var(--muted-foreground)]">
            小记(可选)
          </span>
          <textarea
            value={note}
            onChange={(e) => setNote(e.target.value)}
            rows={3}
            placeholder="当时发生了什么?"
            className="w-full resize-none rounded-[10px] border border-[var(--border)] bg-[var(--muted)] px-3 py-2 text-[13.5px] outline-none focus:border-[var(--primary)]"
          />
        </label>

        <label className="mb-3 block">
          <span className="mb-1 block text-xs font-semibold text-[var(--muted-foreground)]">
            关联习惯(可选)
          </span>
          <select
            value={habit}
            onChange={(e) => setHabit(e.target.value)}
            className="w-full rounded-[10px] border border-[var(--border)] bg-[var(--muted)] px-3 py-2 text-[13.5px] outline-none focus:border-[var(--primary)]"
          >
            <option value="">不关联</option>
            {habits.map((h) => (
              <option key={h.name} value={h.name}>
                {h.name}
              </option>
            ))}
          </select>
        </label>

        <label className="mb-4 block">
          <span className="mb-1 block text-xs font-semibold text-[var(--muted-foreground)]">
            关联目标(可选)
          </span>
          <select
            value={goalSelection}
            onChange={(e) => setGoalSelection(e.target.value)}
            className="w-full rounded-[10px] border border-[var(--border)] bg-[var(--muted)] px-3 py-2 text-[13.5px] outline-none focus:border-[var(--primary)]"
          >
            <option value="">不关联</option>
            {goals.map((item) => (
              <option key={item.rel} value={item.rel}>
                {item.title}（{item.year}）
              </option>
            ))}
            <option value="custom">手动填写</option>
          </select>
        </label>
        {goalsLoading && (
          <p role="status" className="mb-3 text-xs text-[var(--muted-foreground)]">目标加载中…</p>
        )}
        {goalsError && (
          <p role="alert" className="mb-3 text-xs text-red-600">目标加载失败，请稍后重试，或手动填写</p>
        )}
        {goalSelection === "custom" && (
          <label className="mb-4 block">
            <span className="mb-1 block text-xs font-semibold text-[var(--muted-foreground)]">目标名称</span>
            <input
              value={goal}
              onChange={(e) => setGoal(e.target.value)}
              placeholder="如:绘画10次"
              className="w-full rounded-[10px] border border-[var(--border)] bg-[var(--muted)] px-3 py-2 text-[13.5px] outline-none focus:border-[var(--primary)]"
            />
          </label>
        )}

        <ImageEditor
          defaultColor={colorData?.nextColor ?? "purple"}
          disabled={saving}
          onBusyChange={setReadingImage}
          value={image ?? textImage(title)}
          onChange={setImage}
          title={title}
          note={note}
          date={date}
        />

        {colorError && (
          <p role="alert" className="text-xs text-red-600">
            默认颜色加载失败，请稍后重试
          </p>
        )}

      </div>
    </Modal>
  );
}
