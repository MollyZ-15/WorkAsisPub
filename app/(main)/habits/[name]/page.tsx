"use client";

import { Suspense, useState } from "react";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { ChevronLeft, Pencil } from "lucide-react";
import { useHabitDetail } from "@/lib/hooks/useHabitDetail";
import type { StatsRange } from "@/lib/stats/habits";
import IconChip from "@/components/ui/IconChip";
import { freqKind, freqLabel } from "@/components/habits/freq";
import HabitFormDialog from "@/components/habits/HabitFormDialog";
import CheckInCalendar from "@/components/habits/detail/CheckInCalendar";
import StatsPanel from "@/components/habits/detail/StatsPanel";
import FreqPeriods from "@/components/habits/detail/FreqPeriods";
import StrengthChart from "@/components/habits/detail/StrengthChart";
import LogList from "@/components/habits/detail/LogList";
import { safeHabitReturn } from "@/lib/habits/navigation";
import { createHabitFactWriter } from "@/lib/habits/client-facts";
import { refreshTaskbook } from "@/lib/hooks/refreshTaskbook";
import { useSWRConfig } from "swr";
import dayjs from "dayjs";
import QuantityEntry from "@/components/habits/QuantityEntry";
import HabitNoteDialog from "@/components/habits/HabitNoteDialog";
import { completionLockReason } from "@/lib/habits/completion-sources";

function Section({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-[18px] border border-[var(--border)] bg-[var(--card)] p-4 shadow-[0_4px_20px_rgba(140,124,240,0.06)]">
      <h2 className="mb-3 text-[13px] font-bold">{title}</h2>
      {children}
    </section>
  );
}

export default function HabitDetailPage() {
  return (
    <Suspense fallback={<p className="text-sm text-[var(--muted-foreground)]">加载中…</p>}>
      <HabitDetailContent />
    </Suspense>
  );
}

function HabitDetailContent() {
  const params = useParams<{ name: string }>();
  const search = useSearchParams();
  const from = search.get("from");
  const backHref = safeHabitReturn(from, search.get("returnTo"));
  const backLabel = from === "home" ? "返回首页" : from === "achievements" ? "返回成就" : "返回打卡";
  const name = decodeURIComponent(params.name);
  const router = useRouter();
  const { mutate } = useSWRConfig();
  const [, setFactRevision] = useState(0);
  const [writeFact] = useState(() => createHabitFactWriter(() => setFactRevision(value => value + 1)));
  const [range, setRange] = useState<StatsRange>("month");
  const [anchor, setAnchor] = useState<string | undefined>(undefined);
  const {
    detail,
    error,
    isLoading,
    saveDefinition,
  } = useHabitDetail(name, range, anchor);

  const [editOpen, setEditOpen] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [noteOpen, setNoteOpen] = useState(false);

  if (isLoading && detail === undefined && error === undefined) {
    return <p className="text-sm text-[var(--muted-foreground)]">加载中…</p>;
  }
  if (detail === undefined) {
    return (
      <div>
        <Link
          href={backHref}
          className="mb-4 inline-flex items-center gap-1 text-xs text-[var(--muted-foreground)]"
        >
          <ChevronLeft size={14} /> {backLabel}
        </Link>
        <p className="text-sm text-[var(--muted-foreground)]">
          {error?.message ?? "习惯不存在"}
        </p>
      </div>
    );
  }

  const kind = freqKind(detail.freq);
  const photoDates = new Set(detail.photos.map((p) => p.date));
  const today = detail.today ?? dayjs().format("YYYY-MM-DD");
  const lockReason = completionLockReason(detail.completionSources);
  const refresh = () => refreshTaskbook(mutate, () => router.refresh());
  const pendingDates = writeFact.pendingDates(name);

  const runAction = async (fn: () => Promise<void>, after?: () => void) => {
    if (busy) return;
    setBusy(true);
    setActionError(null);
    try {
      await fn();
      after?.();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "操作失败");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="w-full">
      <Link
        href={backHref}
        className="mb-4 inline-flex items-center gap-1 text-xs text-[var(--muted-foreground)] transition-colors hover:text-[var(--primary)]"
      >
        <ChevronLeft size={14} /> {backLabel}
      </Link>

      {error !== undefined && <p role="alert" className="mb-4 text-sm text-[#E05B8A]">刷新失败，当前显示缓存数据，未丢弃编辑内容：{error.message} <button type="button" className="min-h-11 px-3 underline" onClick={() => void runAction(refresh)}>重试加载</button></p>}
      {pendingDates.map(date => <button key={date} type="button" disabled={busy} className="mb-3 min-h-11 rounded-xl border border-[var(--border)] px-3 text-sm" onClick={() => void runAction(() => writeFact.retry(name, date, refresh))}>重试 {date} 原操作</button>)}
      <div className="mb-5 flex flex-wrap items-center gap-3">
        <IconChip name={detail.icon} tint={detail.iconTint} size={42} />
        <div className="min-w-0 flex-1 basis-40">
          <h1 className="flex items-center gap-2 text-[20px] font-extrabold">
            <span className="truncate">{detail.name}</span>
            {detail.deleted && <span className="flex-none rounded-full bg-[var(--muted)] px-2 py-0.5 text-xs">习惯已删除</span>}
            {detail.archived && !detail.deleted && (
              <span className="flex-none rounded-full bg-[var(--muted)] px-2 py-0.5 text-[10px] font-semibold text-[var(--muted-foreground)]">
                已归档
              </span>
            )}
          </h1>
          <p className="text-[12px] text-[var(--muted-foreground)]">
            {freqLabel(detail.freq)}
          </p>
        </div>
        {!detail.deleted && !detail.archived && <button type="button" disabled={busy || pendingDates.includes(today) || !!lockReason} title={lockReason || undefined} aria-pressed={detail.doneToday ?? false}
          onClick={() => void runAction(async () => {
            await writeFact({ name, date: today, done: !detail.doneToday, expectedValue: detail.doneToday ?? false }, refresh);
            if (!detail.doneToday && detail.promptForNote) setNoteOpen(true);
          })}
          className="min-h-11 rounded-full bg-[var(--primary)] px-5 text-sm font-semibold text-white disabled:opacity-50">{lockReason ? "来源已完成" : detail.doneToday ? "取消今日打卡" : "今日打卡"}</button>}
        {!detail.deleted && !detail.archived && detail.doneToday && <button type="button" onClick={() => setNoteOpen(true)} className="text-xs text-[var(--primary)]">编辑今日备注</button>}
        {!detail.deleted && (
          <button
            type="button"
            aria-label="编辑习惯"
            onClick={() => setEditOpen(true)}
            className="flex h-11 w-11 items-center justify-center rounded-full bg-[var(--muted)] text-[var(--muted-foreground)] transition-colors hover:text-[var(--primary)]"
          >
            <Pencil size={16} />
          </button>
        )}
      </div>

      {actionError !== null && (
        <p className="mb-4 text-[12px] text-[#E05B8A]">{actionError}</p>
      )}
      {detail.deleted && <p className="mb-4 text-sm text-[var(--muted-foreground)]">仅保留历史，不再新增打卡。可从历史记录纠正已有日期的状态、备注和数量。</p>}
      {!detail.deleted && !detail.archived && detail.quantity && <QuantityEntry name={detail.quantity} date={today} total={detail.quantityTotal} onSaved={refresh} />}
      {lockReason && <p className="mb-3 text-xs text-[var(--muted-foreground)]">{lockReason}</p>}
      {noteOpen && !detail.deleted && <HabitNoteDialog habitId={name} displayName={detail.name} date={today} editing initialNote={detail.history.find(entry => entry.date === today)?.note ?? ""} onClose={() => setNoteOpen(false)} onSave={note => writeFact({ name, date: today, noteOnly: true, note }, refresh)} />}

      <div className="flex flex-col gap-4">
        <div className="grid gap-4 lg:grid-cols-2">
          <Section title="打卡日历">
            <CheckInCalendar
              history={detail.history}
              deleted={detail.deleted}
              recordDates={detail.recordDates}
              completionSourcesByDate={detail.completionSourcesByDate}
              retryDates={pendingDates}
              onRetry={date => writeFact.retry(name, date, refresh)}
              onToggle={async (date, done) => {
                await writeFact({ name, date, done: !done, expectedValue: done }, refresh);
              }}
              onMonthChange={(m) => setAnchor(m === dayjs().format("YYYY-MM") ? undefined : m)}
            />
          </Section>

          <div className="flex flex-col gap-4">
            <Section title="统计">
              <StatsPanel
                freq={detail.freq}
                range={range}
                stats={detail.stats}
                anchor={anchor}
                onRangeChange={setRange}
              />
            </Section>

            <Section title="强度分">
              <StrengthChart points={detail.strength} />
            </Section>
          </div>
        </div>

        {kind !== "daily" && detail.periodTarget !== undefined && (
          <Section title={kind === "weekly" ? "每周进度" : "每月进度"}>
            <FreqPeriods
              periods={detail.periods}
              target={detail.periodTarget}
              kind={kind}
            />
          </Section>
        )}

        <Section title="最近打卡 / 历史记录（含未完成）">
          <LogList
            history={detail.history}
            photoDates={photoDates}
            completionNotesByDate={detail.completionNotesByDate}
            habitId={detail.id}
            quantity={detail.quantity}
            quantityRecordsByDate={detail.quantityRecordsByDate}
            onSaveNote={(date, note) => writeFact({ name, date, noteOnly: true, note }, refresh)}
            onQuantitySaved={refresh}
          />
        </Section>

        {detail.photos.length > 0 && (
          <Section title="打卡瞬间">
            <div className="flex gap-2 overflow-x-auto pb-1">
              {detail.photos.map((p) => (
                <img
                  key={p.path}
                  src={`/api/attachments?path=${encodeURIComponent(p.path)}`}
                  alt={`${p.date} 打卡照片`}
                  title={p.date}
                  className="h-20 w-20 flex-none rounded-[10px] object-cover"
                />
              ))}
            </div>
            <Link
              href={`/gallery?habit=${encodeURIComponent(name)}`}
              className="mt-2 inline-block text-xs font-semibold text-[var(--primary)]"
            >
              在画册中浏览/生成作品集 →
            </Link>
          </Section>
        )}
      </div>

      {editOpen && !detail.deleted && (
        <HabitFormDialog
          initial={detail}
          onClose={() => setEditOpen(false)}
          onSave={async (payload) => saveDefinition(payload)}
        />
      )}
    </div>
  );
}
