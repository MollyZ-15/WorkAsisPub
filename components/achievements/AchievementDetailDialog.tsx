"use client";

import { useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import clsx from "clsx";
import dayjs from "dayjs";
import useSWR, { useSWRConfig } from "swr";
import { Download, ExternalLink } from "lucide-react";
import IconChip from "@/components/ui/IconChip";
import { TypeBadge } from "./AchievementCard";
import type { WallItem } from "@/lib/hooks/useAchievements";
import type { HabitDetailView } from "@/lib/habits/detail";
import {
  downloadImage,
  imageUrl,
  itemImage,
  textImage,
  type TextImageColor,
} from "@/lib/achievements/image";
import AchievementImage from "./AchievementImage";
import ImageEditor from "./ImageEditor";
import { primaryButton, secondaryButton } from "./buttonStyles";
import DialogHeader, { dialogAction } from "@/components/ui/DialogHeader";
import Modal from "@/components/ui/Modal";
import type { Achievement } from "@/lib/achievements/achievements";

const jsonFetcher = async <T,>(url: string): Promise<T> => {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`请求失败: ${res.status}`);
  return (await res.json()) as T;
};

/** 近 35 天打卡曲线(5 行 × 7 列,今天在最后)。 */
function CheckinStrip({ history }: { history: HabitDetailView["history"] }) {
  const done = new Set(history.filter((h) => h.done).map((h) => h.date));
  const days = Array.from({ length: 35 }, (_, i) =>
    dayjs()
      .subtract(34 - i, "day")
      .format("YYYY-MM-DD"),
  );
  return (
    <div className="grid grid-cols-7 gap-1.5">
      {days.map((d) => (
        <span
          key={d}
          title={d}
          className={clsx(
            "aspect-square rounded-[5px]",
            done.has(d) ? "bg-[var(--primary)]" : "bg-[var(--muted)]",
          )}
        />
      ))}
    </div>
  );
}

/** Owned achievement image and source context are deliberately separate. */
export default function AchievementDetailDialog({
  item,
  tint,
  onClose,
}: {
  item: WallItem;
  tint: string;
  onClose: () => void;
}) {
  const derived = item.kind === "derived";
  const habit = item.habit;
  const habitName = derived ? (item.habitName ?? habit) : habit;
  const { mutate } = useSWRConfig();
  const [saved] = useState(item);
  const [draft, setDraft] = useState<{
    title: string;
    note: string;
    color?: TextImageColor;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const savedImage = itemImage(derived ? item : saved);
  const image =
    draft && savedImage.mode === "text"
      ? textImage(draft.title, draft.note, draft.color)
      : savedImage;

  const { data: detail } = useSWR<HabitDetailView>(
    habit !== undefined
      ? `/api/habits/${encodeURIComponent(habit)}?range=month`
      : null,
    jsonFetcher,
  );

  const headingId = useId();
  const titleInput = useRef<HTMLInputElement>(null);
  const editButton = useRef<HTMLButtonElement>(null);
  const editing = draft !== null;
  useEffect(() => {
    if (editing) titleInput.current?.focus({ preventScroll: true });
  }, [editing]);

  const title = derived
    ? item.cardKind === "streak"
      ? `「${habitName}」连续 ${item.value} ${item.unit}`
      : `「${habitName}」本年累计 ${item.value} 次`
    : draft?.title ?? item.title;

  const dirty = draft && saved.kind === "achievement" &&
    (draft.title !== saved.title || draft.note !== saved.note || (savedImage.mode === "text" && draft.color !== savedImage.color));
  const canClose = () => !busy && (!dirty || window.confirm("放弃尚未保存的成就修改？"));
  const close = () => { if (canClose()) onClose(); };
  const updateWall = (update: (items: WallItem[]) => WallItem[]) => mutate(
    (key) => typeof key === "string" && (key === "/api/achievements" || key.startsWith("/api/achievements?")),
    (current: { items: WallItem[] } | { nextColor: TextImageColor } | undefined) =>
      current && "items" in current ? { ...current, items: update(current.items) } : current,
    { revalidate: true },
  );

  async function remove() {
    if (busy || item.kind !== "achievement") return;
    if (!confirmingDelete) {
      setConfirmingDelete(true);
      return;
    }
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/achievements", {
        method: "DELETE",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ rel: item.rel }),
      });
      if (!res.ok) throw new Error((await res.json()).error ?? "删除失败");
      await updateWall(items => items.filter(entry => entry.kind !== "achievement" || entry.rel !== item.rel));
      onClose();
    } catch (err) {
      setConfirmingDelete(false);
      setError(err instanceof Error ? err.message : "删除失败");
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    if (busy || !draft?.title.trim() || item.kind !== "achievement") return;
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/achievements", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ rel: item.rel, title: draft.title, note: draft.note, color: draft.color }),
      });
      if (!res.ok) throw new Error((await res.json()).error ?? "保存失败");
      const { achievement } = await res.json() as { achievement: Achievement };
      await updateWall(items => items.map(entry =>
        entry.kind === "achievement" && entry.rel === achievement.rel ? { ...achievement, kind: "achievement" } : entry,
      ));
      setDraft(null);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存失败");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal labelledBy={headingId} onCancel={close} mobileSheet>
      <DialogHeader id={headingId} title={title}>
        {draft ? <>
          <button type="button" disabled={busy} className={dialogAction.neutral} onClick={() => {
            if (!canClose()) return;
            setDraft(null);
            requestAnimationFrame(() => editButton.current?.focus({ preventScroll: true }));
          }}>取消</button>
          <button type="button" disabled={busy || !draft.title.trim()} className={dialogAction.primary} onClick={save}>
            {busy ? "处理中…" : "保存成就"}
          </button>
        </> : <>
          {saved.kind === "achievement" && (
            <button type="button" disabled={busy} className={dialogAction.danger} onClick={remove}>
              {confirmingDelete ? busy ? "处理中…" : "确认删除？" : "删除成就"}
            </button>
          )}
          <button type="button" onClick={close} disabled={busy} className={dialogAction.neutral}>关闭</button>
          {saved.kind === "achievement" && (
            <button type="button" ref={editButton} disabled={busy} className={dialogAction.primary} onClick={() => {
              setConfirmingDelete(false);
              setDraft({ title: saved.title, note: saved.note, ...(image.mode === "text" ? { color: image.color } : {}) });
            }}>编辑成就</button>
          )}
        </>}
      </DialogHeader>
      <div className="p-5">
        {error && <p role="alert" className="mb-3 text-xs text-red-600">{error}</p>}
        <div className="mb-4 flex items-center gap-2.5">
          <IconChip name={derived ? item.icon : "trophy"} tint={tint} size={34} />
          <p className="text-[11px] text-[var(--muted-foreground)]">{derived ? "进行中 · 实时统计" : item.date}</p>
          <TypeBadge type={derived ? item.cardKind : item.type} />
        </div>

        <AchievementImage image={image} date={item.date} />
        <div className="my-3 flex flex-wrap gap-2 text-xs">
          <button
            type="button"
            disabled={busy}
            className={primaryButton}
            onClick={async () => {
              setBusy(true);
              setError("");
              try {
                await downloadImage(image, item.date);
              } catch (err) {
                setError(err instanceof Error ? err.message : "下载失败");
              } finally {
                setBusy(false);
              }
            }}
          >
            <Download size={16} aria-hidden="true" />
            {derived
              ? "下载当前快照 PNG"
              : image.mode === "photo"
                ? "下载原图"
                : "下载 PNG"}
          </button>
          {image.mode === "photo" && (
            <a
              href={imageUrl(image, item.date)}
              target="_blank"
              rel="noreferrer"
              className={secondaryButton}
            >
              <ExternalLink size={16} aria-hidden="true" />
              查看原图
            </a>
          )}
        </div>
        {draft && (
          <>
            <label className="mb-3 block text-xs">
              标题
              <input
                disabled={busy}
                ref={titleInput}
                value={draft.title}
                onChange={(e) => setDraft({ ...draft, title: e.target.value })}
                className="mt-1 w-full rounded-md border border-[var(--border)] bg-[var(--muted)] p-2 focus:border-[var(--primary)]"
              />
            </label>
            <label className="mb-3 block text-xs">
              小记
              <textarea
                disabled={busy}
                value={draft.note}
                rows={3}
                onChange={(e) => setDraft({ ...draft, note: e.target.value })}
                className="mt-1 w-full rounded-md border border-[var(--border)] bg-[var(--muted)] p-2 focus:border-[var(--primary)]"
              />
            </label>
            {image.mode === "text" && (
              <ImageEditor
                disabled={busy}
                value={image}
                onChange={(value) => {
                  if (value.mode === "text")
                    setDraft({ ...draft, color: value.color });
                }}
                title={draft.title}
                note={draft.note}
                date={item.date}
                allowPhoto={false}
                showPreview={false}
              />
            )}
          </>
        )}
        {!draft && saved.kind === "achievement" && saved.note && (
          <p className="mb-4 whitespace-pre-wrap break-words text-xs">
            {saved.note}
          </p>
        )}

        {(habit !== undefined ||
          (item.kind === "achievement" && item.goal !== undefined)) && (
          <div className="mb-4 flex flex-wrap gap-1.5">
            {habit !== undefined && (
              <Link
                href={`/habits/${encodeURIComponent(habit)}?from=achievements`}
                className="rounded-full bg-[var(--violet-faint)] px-2.5 py-1 text-[11px] font-semibold text-[var(--primary-strong)]"
              >
                习惯 · {habitName} →
              </Link>
            )}
            {item.kind === "achievement" && item.goal !== undefined && (
              <span className="rounded-full bg-[var(--muted)] px-2.5 py-1 text-[11px] text-[var(--muted-foreground)]">
                目标 · {item.goal}
              </span>
            )}
          </div>
        )}

        {habit !== undefined && detail !== undefined && (
          <div className="mb-4">
            <p className="mb-1.5 text-xs font-semibold text-[var(--muted-foreground)]">
              近 35 天打卡
            </p>
            <CheckinStrip history={detail.history} />
          </div>
        )}
      </div>
    </Modal>
  );
}
