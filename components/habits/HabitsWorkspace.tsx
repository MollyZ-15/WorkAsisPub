"use client";

import { useState } from "react";
import Link from "next/link";
import useSWR, { useSWRConfig } from "swr";
import { useRouter } from "next/navigation";
import dayjs from "dayjs";
import { Plus } from "lucide-react";
import { useHabits, type HabitViewItem } from "@/lib/hooks/useHabits";
import { useDayMedia } from "@/lib/hooks/useMedia";
import HabitCard from "@/components/habits/HabitCard";
import HabitFormDialog from "@/components/habits/HabitFormDialog";
import CollectionHeader, { CollectionSearch, collectionAction } from "@/components/ui/CollectionHeader";
import type { HabitDefinition } from "@/lib/habits/definitions";
import { refreshTaskbook } from "@/lib/hooks/refreshTaskbook";
import SyncSuggestion from "./SyncSuggestion";

const fetchDefinitions = async (url: string): Promise<{ habits: HabitDefinition[] }> => {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`请求失败: ${res.status}`);
  return res.json();
};

export default function HabitsWorkspace({ detailHref }: { detailHref?: (name: string) => string }) {
  const today = dayjs().format("YYYY-MM-DD");
  const { habits, error, isLoading, check, uncheck, saveNote, saveDefinition } =
    useHabits(today);
  const { media, upload } = useDayMedia(today);
  const { mutate } = useSWRConfig();
  const router = useRouter();
  const refresh = () => refreshTaskbook(mutate, () => router.refresh());
  const {
    data: definitions,
    error: definitionsError,
    isLoading: definitionsLoading,
    mutate: reloadDefinitions,
  } = useSWR("/api/habits/definitions", fetchDefinitions);
  const [query, setQuery] = useState("");
  const keyword = query.trim().toLocaleLowerCase();
  const matches = (h: { name: string }) => h.name.toLocaleLowerCase().includes(keyword);
  const archived = definitions?.habits.filter((h) => h.archived && !h.deleted && matches(h)) ?? [];
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<HabitViewItem | undefined>(undefined);
  const [suggestFor, setSuggestFor] = useState<{ id: string; name: string } | null>(null);

  // 今日待打卡在前,已完成沉底
  const sorted = [...habits].sort(
    (a, b) => Number(a.doneToday) - Number(b.doneToday)
  );

  const openCreate = () => {
    setEditing(undefined);
    setDialogOpen(true);
  };
  const openEdit = (h: HabitViewItem) => {
    setEditing(h);
    setDialogOpen(true);
  };

  return (
    <div className="w-full">
      <CollectionHeader title="打卡">
        <button
          type="button"
          onClick={openCreate}
          disabled={!!error || !!definitionsError || definitionsLoading}
          className={collectionAction}
        >
          <Plus size={14} strokeWidth={2.5} /> 新建习惯
        </button>
      </CollectionHeader>
      <div className="mb-4 flex"><CollectionSearch label="搜索习惯" value={query} onChange={setQuery} /></div>

      {suggestFor && (
        <SyncSuggestion
          habit={suggestFor}
          onBound={() => setSuggestFor(null)}
          onDismiss={() => {
            try {
              localStorage.setItem(`sync-suggest:bbdc:${suggestFor.id}`, "1");
            } catch {
              /* Dismissal memory is a convenience, not business data. */
            }
            setSuggestFor(null);
          }}
        />
      )}

      {error || definitionsError ? (
        <p role="alert" className="text-sm text-red-500">习惯加载失败，未显示为可编辑的空列表。<button type="button" onClick={() => { void refresh(); void reloadDefinitions(); }}>重试</button></p>
      ) : isLoading ? (
        <p className="text-sm text-[var(--muted-foreground)]">加载中…</p>
      ) : !habits.some(matches) ? (
        <p className="text-sm text-[var(--muted-foreground)]">
          {keyword ? "没有匹配的日常习惯。" : "还没有习惯，点「新建习惯」开始。"}
        </p>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {sorted.filter(matches).map((h) => (
            <HabitCard
              key={h.id}
              habit={h}
              photos={media.filter((m) => m.habit === h.id)}
              detailHref={detailHref?.(h.id)}
              onQuantitySaved={refresh}
              onToggle={async () => { await (h.doneToday ? uncheck(h.id) : check(h.id)); }}
              onEdit={() => openEdit(h)}
              onSaveNote={async (note) => {
                await saveNote(h.id, note);
              }}
              onUploadPhoto={async (file) => {
                await upload(h.id, file);
              }}
            />
          ))}
        </div>
      )}

      <section aria-labelledby="archived-habits" className="mt-8 border-t border-[var(--border)] pt-4">
        <h2 id="archived-habits" className="mb-2 text-sm font-semibold text-[var(--muted-foreground)]">
          已归档
        </h2>
        {definitionsError ? (
          <p role="alert" className="text-sm text-[var(--muted-foreground)]">
            已归档习惯加载失败。
            <button type="button" onClick={() => void reloadDefinitions()} className="ml-2 text-[var(--primary)] underline">
              重试
            </button>
          </p>
        ) : definitionsLoading ? (
          <p role="status" className="text-sm text-[var(--muted-foreground)]">加载中…</p>
        ) : archived.length === 0 ? (
          <p className="text-sm text-[var(--muted-foreground)]">暂无已归档习惯。</p>
        ) : (
          <ul className="flex flex-wrap gap-x-4 gap-y-2">
            {archived.map((h) => (
              <li key={h.id} className="min-w-0 max-w-full">
                <Link href={detailHref?.(h.id) ?? `/habits/${encodeURIComponent(h.id)}`} className="break-words text-sm text-[var(--muted-foreground)] underline underline-offset-4 hover:text-[var(--primary)]">
                  {h.name}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="deleted-habits" className="mt-6 border-t border-[var(--border)] pt-4">
        <h2 id="deleted-habits" className="mb-2 text-sm font-semibold">已删除习惯历史</h2>
        <p className="mb-2 text-xs text-[var(--muted-foreground)]">仅查看历史和纠正已有日期，不参与日常打卡。</p>
        {definitionsError ? <p role="alert">历史加载失败，请使用上方重试。</p> : definitionsLoading ? <p role="status">加载中…</p> : <ul className="flex flex-wrap gap-3">
          {definitions?.habits.filter(h => h.deleted && matches(h)).map(h => <li key={h.id} className="min-w-0 max-w-full"><Link className="inline-flex min-h-11 items-center break-words text-sm text-[var(--primary)] underline" href={detailHref?.(h.id) ?? `/habits/${encodeURIComponent(h.id)}`}>{h.name}</Link></li>)}
        </ul>}
      </section>

      {dialogOpen && (
        <HabitFormDialog
          {...(editing !== undefined ? { initial: editing } : {})}
          onClose={() => setDialogOpen(false)}
          onSave={async (payload, name) => {
            const isCreate = name === undefined;
            const saved: { result?: { id: string; name: string } } = {};
            await saveDefinition(payload, name, (result) => {
              saved.result = result;
            });
            await reloadDefinitions();
            if (isCreate && saved.result) {
              const created = saved.result;
              try {
                if (!localStorage.getItem(`sync-suggest:bbdc:${created.id}`))
                  setSuggestFor(created);
              } catch {
                setSuggestFor(created);
              }
            }
          }}
        />
      )}
    </div>
  );
}
