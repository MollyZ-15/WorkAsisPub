"use client";

import { useId, useState } from "react";
import useSWR, { useSWRConfig } from "swr";
import { Check, X } from "lucide-react";
import IconChip from "@/components/ui/IconChip";
import { TypeBadge } from "./AchievementCard";
import ImageEditor from "./ImageEditor";
import { primaryButton, secondaryButton } from "./buttonStyles";
import {
  type ImageInput,
  iconNameFor,
  textImage,
} from "@/lib/achievements/image";
import { useAchievementDefaultColor } from "@/lib/hooks/useAchievements";
import { isDomain, modePath, type Domain } from "@/lib/mode";

/** 待确认候选(与 lib/achievements/pending.ts 的 AchievementCandidate 对应)。 */
interface PendingItem {
  id: string;
  kind: "ai" | "goal";
  domain: Domain;
  title: string;
  date: string;
  note: string;
  source: string;
  goal?: string;
  habit?: string;
}

interface PendingResponse {
  items: PendingItem[];
}

const fetcher = async (url: string): Promise<PendingResponse> => {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`请求失败: ${res.status}`);
  return (await res.json()) as PendingResponse;
};

/**
 * 置顶待确认区(spec §4.4):AI 提取/目标达成的新成就带 AI 注解和来源,
 * 「上墙」落 vault,「忽略」丢弃且同类不再提议。为空时不占位。
 *
 * `domain` 是当前模式:待确认区是操作队列,只该出现本域候选。
 * 它跟成就墙的「全部显示」无关——那是查看,这是待办。
 */
export default function PendingQueue({ domain }: { domain: Domain }) {
  const { data: colorData, error: colorError } = useAchievementDefaultColor();
  const { data, error, mutate } = useSWR<PendingResponse>(
    `/api/achievements/pending?domain=${domain}`,
    fetcher,
  );
  const { mutate: globalMutate } = useSWRConfig();
  const [busy, setBusy] = useState<string | null>(null);
  const [readingImage, setReadingImage] = useState(false);
  const [actError, setActError] = useState<string | null>(null);
  const [confirmedDomain, setConfirmedDomain] = useState<Domain | null>(null);
  const domainFieldName = useId();
  const [preview, setPreview] = useState<{
    item: PendingItem;
    image: ImageInput;
    title: string;
    note: string;
    targetDomain: Domain;
  } | null>(null);

  const items = data?.items ?? [];
  if ((error !== undefined || items.length === 0) && !confirmedDomain && !preview) return null;

  const act = async (
    action: "confirm" | "dismiss",
    id: string,
    image?: ImageInput,
    edits?: { title: string; note: string; targetDomain: Domain },
  ) => {
    setBusy(id);
    setActError(null);
    setConfirmedDomain(null);
    try {
      const res = await fetch(`/api/achievements/pending/${action}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id, image, domain, ...edits }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as {
          error?: string;
        } | null;
        throw new Error(body?.error ?? `操作失败: ${res.status}`);
      }
      const result = (await res.json()) as PendingResponse & { confirmedDomain?: Domain };
      if (action === "confirm" && isDomain(result.confirmedDomain)) {
        setConfirmedDomain(result.confirmedDomain);
      }
      setPreview(null);
      await mutate(result);
      // 上墙后成就墙列表也要刷新
      await globalMutate(
        (key) =>
          typeof key === "string" &&
          (key === "/api/achievements" || key.startsWith("/api/achievements?")),
      );
    } catch (err) {
      setActError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="mb-5 rounded-[18px] border border-[var(--primary)]/30 bg-[var(--card)] p-4">
      {confirmedDomain && (
        <p role="status" className="mb-3 text-sm font-medium text-[var(--primary-strong)]">
          已上墙至{confirmedDomain === "work" ? "工作" : "生活"}成就墙。
          {confirmedDomain !== domain && (
            <a className="ml-2 underline" href={modePath(confirmedDomain, "/achievements")}>前往查看</a>
          )}
        </p>
      )}
      {items.length > 0 && (
        <p className="mb-3 text-[13px] font-bold text-[var(--primary-strong)]">
          待确认 · {items.length} 条新成就
        </p>
      )}
      <div className="flex flex-col gap-3">
        {items.map((item) => (
          <div
            key={item.id}
            className="flex items-start gap-3 rounded-[14px] bg-[var(--muted)] px-3.5 py-3"
          >
            <IconChip
              name={iconNameFor(item.title, item.note)}
              tint="#F3E8FF"
              size={32}
            />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-[14px] font-bold">{item.title}</p>
                <TypeBadge type={item.kind} />
                <span className="text-[11px] text-[var(--muted-foreground)]">
                  {item.date}
                </span>
              </div>
              {item.note !== "" && (
                <p className="mt-1 text-xs text-[var(--foreground)]">
                  {item.note}
                </p>
              )}
              {item.source !== "" && (
                <p className="mt-0.5 truncate text-[11px] text-[var(--muted-foreground)]">
                  来源:{item.source}
                </p>
              )}
            </div>
            <div className="flex shrink-0 gap-1.5">
              <button
                type="button"
                disabled={busy !== null}
                onClick={() =>
                  setPreview({
                    item,
                    image: textImage(item.title, item.note),
                    title: item.title,
                    note: item.note,
                    targetDomain: item.domain,
                  })
                }
                className={primaryButton}
              >
                <Check size={13} strokeWidth={2.5} /> 预览
              </button>
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => void act("dismiss", item.id)}
                className={secondaryButton}
              >
                <X size={13} strokeWidth={2.5} /> 忽略
              </button>
            </div>
          </div>
        ))}
      </div>
      {actError !== null && (
        <p className="mt-2 text-xs text-red-500">{actError}</p>
      )}
      {preview && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-label="确认成就图片"
            className="max-h-[85vh] w-full max-w-[480px] overflow-y-auto rounded-2xl bg-[var(--card)] p-5"
          >
            <h2 className="font-bold">确认成就</h2>
            <fieldset disabled={busy !== null} className="mt-3">
              <legend className="text-xs font-semibold">成就归属</legend>
              <div className="mt-1 grid grid-cols-2 gap-2">
                {(["life", "work"] as const).map((targetDomain) => (
                  <label key={targetDomain} className="flex cursor-pointer items-center gap-2 rounded-md border border-[var(--border)] bg-[var(--muted)] p-2.5 text-sm has-[:checked]:border-[var(--primary)]">
                    <input
                      type="radio"
                      name={domainFieldName}
                      value={targetDomain}
                      checked={preview.targetDomain === targetDomain}
                      onChange={() => setPreview({ ...preview, targetDomain })}
                      className="accent-[var(--primary)]"
                    />
                    {targetDomain === "work" ? "工作成就" : "生活成就"}
                  </label>
                ))}
              </div>
              <p className="mt-1 text-[11px] text-[var(--muted-foreground)]">
                只改变上墙的归属，不移动原日记。
              </p>
            </fieldset>
            <label className="mt-3 block text-xs">
              标题
              <input
                disabled={busy !== null}
                value={preview.title}
                onChange={(e) =>
                  setPreview({ ...preview, title: e.target.value })
                }
                className="mt-1 w-full rounded-md border border-[var(--border)] bg-[var(--muted)] p-2 focus:border-[var(--primary)]"
              />
            </label>
            <label className="mt-3 block text-xs">
              小记
              <textarea
                disabled={busy !== null}
                value={preview.note}
                rows={3}
                onChange={(e) =>
                  setPreview({ ...preview, note: e.target.value })
                }
                className="mt-1 w-full rounded-md border border-[var(--border)] bg-[var(--muted)] p-2 focus:border-[var(--primary)]"
              />
            </label>
            <ImageEditor
              defaultColor={colorData?.nextColor ?? "purple"}
              disabled={busy !== null}
              onBusyChange={setReadingImage}
              value={preview.image}
              title={preview.title}
              note={preview.note}
              date={preview.item.date}
              onChange={(image) => setPreview({ ...preview, image })}
            />
            {actError && (
              <p role="alert" className="text-xs text-red-600">
                {actError}
              </p>
            )}
            {colorError && (
              <p role="alert" className="text-xs text-red-600">
                默认颜色加载失败，请稍后重试
              </p>
            )}
            <div className="flex justify-end gap-4 text-sm">
              <button
                type="button"
                disabled={busy !== null || readingImage}
                onClick={() => setPreview(null)}
                className={secondaryButton}
              >
                取消
              </button>
              <button
                type="button"
                disabled={
                  busy !== null || readingImage || !colorData || !preview.title.trim()
                }
                onClick={() => {
                  if (!readingImage)
                    void act("confirm", preview.item.id, preview.image, {
                      title: preview.title,
                      note: preview.note,
                      targetDomain: preview.targetDomain,
                    });
                }}
                className={primaryButton}
              >
                {busy ? "保存中…" : preview.targetDomain === "work" ? "确认上墙 · 工作" : "确认上墙 · 生活"}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
