"use client";

import { Suspense, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import useSWR from "swr";
import dayjs from "dayjs";
import clsx from "clsx";
import { Check, Images } from "lucide-react";
import { useHabits } from "@/lib/hooks/useHabits";
import { isEntityId } from "@/lib/identity";

interface GalleryPhotoItem {
  date: string;
  path: string;
  habit?: string;
  habitName?: string;
  url: string;
}

interface GalleryResponse {
  photos: GalleryPhotoItem[];
}

const fetcher = async (url: string): Promise<GalleryResponse> => {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`请求失败: ${res.status}`);
  return (await res.json()) as GalleryResponse;
};

export default function GalleryPage() {
  return (
    <Suspense>
      <GalleryInner />
    </Suspense>
  );
}

function GalleryInner() {
  const params = useSearchParams();
  const today = dayjs().format("YYYY-MM-DD");
  const [month, setMonth] = useState(dayjs().format("YYYY-MM"));
  const [habit, setHabit] = useState(params.get("habit") ?? "");
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [title, setTitle] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const { habits } = useHabits(today);
  const query =
    `/api/gallery?month=${month}` +
    (habit !== "" ? `&habit=${encodeURIComponent(habit)}` : "");
  const { data, error, isLoading } = useSWR<GalleryResponse>(query, fetcher);
  const photos = useMemo(() => data?.photos ?? [], [data]);

  function habitLabel(reference: string, name?: string) {
    const definition = habits.find((h) => h.id === reference) ??
      habits.find((h) => h.name === reference);
    if (definition) return definition.name;
    const resolved = name ?? photos.find((p) => p.habit === reference && p.habitName)?.habitName;
    if (resolved && resolved !== reference) return resolved;
    return isEntityId(reference, "h") ? "未知习惯" : reference;
  }

  const defaultTitle =
    habit !== ""
      ? `${month.slice(0, 4)}-${habitLabel(habit)}作品集`
      : `${month} 打卡画册`;

  const toggle = (p: string) => {
    const next = new Set(selected);
    if (next.has(p)) next.delete(p);
    else next.add(p);
    setSelected(next);
    setMessage(null);
  };

  const generate = async () => {
    const chosen = photos.filter((p) => selected.has(p.path));
    if (chosen.length === 0) return;
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch("/api/gallery", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: title.trim() !== "" ? title : defaultTitle,
          photos: chosen.map(({ date, path, habit: h }) => ({
            date,
            path,
            ...(h !== undefined ? { habit: h } : {}),
          })),
        }),
      });
      const body = (await res.json().catch(() => null)) as {
        path?: string;
        error?: string;
      } | null;
      if (!res.ok) throw new Error(body?.error ?? `生成失败: ${res.status}`);
      setMessage(`已生成 ${body?.path ?? ""}(Obsidian 可直接打开)`);
      setSelected(new Set());
      setTitle("");
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "生成失败");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="w-full">
      <div className="mb-5 flex items-center justify-between gap-3">
        <h1 className="text-[22px] font-extrabold">画册</h1>
        <input
          type="month"
          value={month}
          onChange={(e) => {
            setMonth(e.target.value);
            setSelected(new Set());
          }}
          className="rounded-full border border-[var(--border)] bg-[var(--card)] px-3 py-1.5 text-xs font-semibold"
        />
      </div>

      <div className="mb-4 flex flex-wrap gap-1.5">
        {["", ...habits.map((h) => h.name)].map((name) => (
          <button
            key={name === "" ? "__all" : name}
            type="button"
            onClick={() => {
              setHabit(name);
              setSelected(new Set());
            }}
            className={clsx(
              "rounded-full px-3 py-1 text-xs font-semibold",
              habit === name
                ? "bg-[var(--primary)] text-white"
                : "border border-[var(--border)] bg-[var(--card)]"
            )}
          >
            {name === "" ? "全部习惯" : name}
          </button>
        ))}
      </div>

      {isLoading && (
        <p className="text-sm text-[var(--muted-foreground)]">加载中…</p>
      )}
      {error !== undefined && (
        <p className="text-sm text-red-500">加载失败,请刷新重试</p>
      )}
      {!isLoading && error === undefined && photos.length === 0 && (
        <p className="text-sm text-[var(--muted-foreground)]">
          这个月份还没有打卡照片
        </p>
      )}

      <div className="grid grid-cols-3 gap-2 sm:grid-cols-4 md:grid-cols-6 2xl:grid-cols-8">
        {photos.map((p) => {
          const on = selected.has(p.path);
          const label = p.habit !== undefined ? habitLabel(p.habit, p.habitName) : undefined;
          return (
            <button
              key={p.path}
              type="button"
              onClick={() => toggle(p.path)}
              title={`${p.date}${label !== undefined ? ` · ${label}` : ""}`}
              className={clsx(
                "relative aspect-square overflow-hidden rounded-[12px] border-2",
                on ? "border-[var(--primary)]" : "border-transparent"
              )}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={p.url}
                alt={`${p.date} 打卡照片`}
                className="h-full w-full object-cover"
              />
              {on && (
                <span className="absolute right-1 top-1 flex h-5 w-5 items-center justify-center rounded-full bg-[var(--primary)] text-white">
                  <Check size={12} strokeWidth={3} />
                </span>
              )}
              <span className="absolute bottom-0 left-0 right-0 bg-black/45 px-1.5 py-0.5 text-left text-[10px] text-white">
                {p.date.slice(5)}
                {label !== undefined ? ` · ${label}` : ""}
              </span>
            </button>
          );
        })}
      </div>

      {selected.size > 0 && (
        <div className="sticky bottom-4 mt-5 flex items-center gap-2 rounded-[16px] border border-[var(--border)] bg-[var(--card)] p-3 shadow-lg">
          <span className="text-xs font-semibold">已选 {selected.size} 张</span>
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={defaultTitle}
            className="min-w-0 flex-1 rounded-full border border-[var(--border)] bg-transparent px-3 py-1.5 text-xs"
          />
          <button
            type="button"
            disabled={busy}
            onClick={generate}
            className="flex items-center gap-1 rounded-full bg-[var(--primary)] px-3.5 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
          >
            <Images size={14} strokeWidth={2.5} />
            {busy ? "生成中…" : "生成画册"}
          </button>
        </div>
      )}
      {message !== null && (
        <p className="mt-3 text-xs text-[var(--muted-foreground)]">{message}</p>
      )}
    </div>
  );
}
