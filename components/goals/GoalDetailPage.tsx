"use client";

import { Suspense, useState } from "react";
import Link from "next/link";
import { useParams, usePathname, useRouter, useSearchParams } from "next/navigation";
import useSWR, { useSWRConfig } from "swr";
import clsx from "clsx";
import { Archive, ArchiveRestore, ChevronLeft, Pencil, Trash2 } from "lucide-react";
import IconChip from "@/components/ui/IconChip";
import { metricDescription } from "@/lib/goals/describe";
import { modeFromPathname, modePath } from "@/lib/mode";
import GoalSourceLabel from "@/components/goals/GoalSourceLabel";
import GoalJournal from "@/components/goals/GoalJournal";
import type { Goal, GoalStatus } from "@/lib/goals/goals";
import { fetchQuantityProgress } from "@/components/goals/QuantityProgressForm";
import { parseMetricSource } from "@/lib/goals/metric-source";
import GoalFormDialog from "@/components/goals/GoalFormDialog";
import { useGoals } from "@/lib/hooks/useGoals";
import { collectionAction } from "@/components/ui/CollectionHeader";

interface Detail {
  goal: {
    rel: string;
    title: string;
    year: number;
    icon?: string;
    iconTint?: string;
    category?: string;
    priority?: number;
    reward?: string;
    status: GoalStatus;
    mode?: "metric" | "direction";
    start?: string;
    end?: string;
    metric?: { source: string; target?: number };
    body: string;
    progress?: number;
    taskbookPolicy?: Goal["taskbookPolicy"];
  };
  progress: { value: number; current: number; target: number; note?: string };
  time: { elapsed: number; delta: number; label: "超前" | "落后" | "持平" };
  monthly: Array<{ month: string; count: number }>;
  contributions: Array<{
    source: string;
    kind: "habit" | "quantity" | "event" | "library";
    items: Array<{ date: string; text: string }>;
  }>;
  planItems: Array<{ rel: string; state: string; content: string }>;
}

const fetcher = async (url: string): Promise<Detail> => {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`请求失败: ${res.status}`);
  return (await res.json()) as Detail;
};

function Section({
  title,
  id,
  children,
}: {
  title: string;
  id?: string;
  children: React.ReactNode;
}) {
  return (
    <section id={id} className="rounded-[18px] border border-[var(--border)] bg-[var(--card)] p-4 shadow-[0_4px_20px_rgba(140,124,240,0.06)]">
      <h2 className="mb-3 text-[13px] font-bold">{title}</h2>
      {children}
    </section>
  );
}

const STATE_ICON: Record<string, string> = {
  done: "☑",  todo: "☐",
};

const KIND_LABEL: Record<Detail["contributions"][number]["kind"], string> = {
  habit: "打卡记录",
  quantity: "进度记录",
  event: "事件流",
  library: "读完的书",
};

export default function GoalDetailPage() {
  return (
    <Suspense>
      <GoalDetailInner />
    </Suspense>
  );
}

function GoalDetailInner() {
  const params = useParams<{ title: string }>();
  const search = useSearchParams();
  const title = decodeURIComponent(params.title);
  const year = search.get("year") ?? String(new Date().getFullYear());
  const router = useRouter();
  const { mutate: revalidate } = useSWRConfig();
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [editOpen, setEditOpen] = useState(false);
  /** 本组件同时服务 /goals/[title] 与 /work/goals/[title]——域由地址决定。 */
  const mode = modeFromPathname(usePathname());
  const { goals, save } = useGoals(mode);
  const endpoint = `/api/goals/${encodeURIComponent(title)}?year=${encodeURIComponent(year)}&domain=${mode}`;
  const { data, error, isLoading, mutate } = useSWR<Detail>(
    endpoint,
    fetcher
  );
  const quantitySource = parseMetricSource(data?.goal.metric?.source ?? "");
  const { data: quantityProgress } = useSWR(quantitySource.kind === "quantity" && quantitySource.terms.length === 1 ? `/api/goals/quantity-progress?goalRel=${encodeURIComponent(data!.goal.rel)}&limit=1` : null, fetchQuantityProgress);

  const runAction = async (action: "archive" | "restore" | "delete") => {
    if (busy) return;
    setBusy(true);
    setActionError(null);
    try {
      const res = await fetch(endpoint, action === "delete" ? {
        method: "DELETE",
      } : {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: action === "archive" ? "archived" : "active" }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => null) as { error?: string } | null;
        throw new Error(body?.error ?? `操作失败: ${res.status}`);
      }
      await revalidate(`/api/goals?domain=${mode}`);
      if (action === "delete") {
        await mutate(undefined, { revalidate: false });
        router.push(modePath(mode, "/goals"));
      } else {
        await mutate();
      }
      setConfirmDelete(false);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "操作失败");
    } finally {
      setBusy(false);
    }
  };

  if (isLoading) {
    return <p className="text-sm text-[var(--muted-foreground)]">加载中…</p>;
  }
  if (error !== undefined || data === undefined) {
    return (
      <div>
        <Link
          href={modePath(mode, "/taskbook")}
          className="mb-4 inline-flex items-center gap-1 text-sm text-[var(--muted-foreground)]"
        >
          <ChevronLeft size={16} /> 任务书
        </Link>
        <p className="text-sm text-red-500">目标不存在或加载失败</p>
      </div>
    );
  }

  const { goal, progress, time, monthly, contributions, planItems } = data;
  const direction = goal.mode === "direction";
  const pct = Math.min(Math.round(progress.value * 100), 100);
  const timePct = Math.round(time.elapsed * 100);
  const deltaPct = Math.abs(Math.round(time.delta * 100));

  return (
    <div className="w-full">
      <Link
        href={`${modePath(mode, "/taskbook")}?goal=${encodeURIComponent(goal.rel)}`}
        className="mb-4 inline-flex items-center gap-1 text-sm text-[var(--muted-foreground)]"
      >
        <ChevronLeft size={16} /> 任务书
      </Link>

      <div className="mb-4 flex items-center gap-3">
        <IconChip name={goal.icon ?? "target"} tint={goal.iconTint} size={44} />
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-[20px] font-extrabold">{goal.title}</h1>
          <p className="text-xs text-[var(--muted-foreground)]">
            {goal.category ?? "未分类"}
            {goal.status === "archived" ? " · 已归档" : ""}
            {goal.reward !== undefined ? ` · 🎁 ${goal.reward}` : ""}
          </p>
        </div>
        <button type="button" disabled={busy} className={collectionAction} onClick={() => setEditOpen(true)}>
          <Pencil size={14} aria-hidden="true" /> 编辑目标
        </button>
      </div>
      {editOpen && <GoalFormDialog
        initial={{ ...goal, manualProgress: goal.progress, progress }}
        categories={Array.from(new Set(goals.flatMap(item => item.category ? [item.category] : [])))}
        onClose={() => setEditOpen(false)}
        onSave={async input => {
          await save(input, true);
          if (input.title === goal.title) await mutate();
          else {
            const query = new URLSearchParams(search);
            query.set("year", String(input.year));
            router.replace(modePath(mode, `/goals/${encodeURIComponent(input.title)}?${query}`));
          }
        }}
        onDeleted={async () => { router.push(modePath(mode, "/goals")); }}
        onArchived={() => { void mutate(); }}
      />}

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={() => void runAction(goal.status === "archived" ? "restore" : "archive")}
          className="flex items-center gap-1 rounded-full bg-[var(--muted)] px-3 py-1.5 text-xs font-semibold disabled:opacity-50"
        >
          {goal.status === "archived" ? <ArchiveRestore size={14} /> : <Archive size={14} />}
          {goal.status === "archived" ? "恢复追踪" : "归档"}
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => setConfirmDelete(true)}
          className="flex items-center gap-1 rounded-full bg-[#FFE4EC] px-3 py-1.5 text-xs font-semibold text-[#E05B8A] disabled:opacity-50"
        >
          <Trash2 size={14} /> 删除
        </button>
        <p className="text-xs text-[var(--muted-foreground)]">归档保留目标内容，可随时恢复追踪。</p>
      </div>
      {confirmDelete && (
        <div className="mb-4 rounded-xl border border-[var(--border)] p-3">
          <p className="mb-3 text-sm">删除将永久移除目标文档及备注，不会删除关联习惯和打卡记录。确定删除？</p>
          <div className="flex gap-3">
            <button type="button" disabled={busy} onClick={() => void runAction("delete")} className="text-sm font-semibold text-[#E05B8A] disabled:opacity-50">确认删除</button>
            <button type="button" disabled={busy} onClick={() => setConfirmDelete(false)} className="text-sm">取消</button>
          </div>
        </div>
      )}
      {actionError !== null && <p role="alert" className="mb-4 text-sm text-[#E05B8A]">{actionError}</p>}

      <div className="grid gap-3">
        <Section title={direction ? "累计" : "进度"}>
          <div className="mb-2 flex items-baseline gap-2">
            <span className="text-[26px] font-extrabold">
              {direction ? `累计 ${progress.current}` : progress.target > 0 && goal.metric?.source !== "manual"
                ? `${progress.current}/${progress.target}${quantityProgress?.unit ?? ""}`
                : `${pct}%`}
            </span>
            <span className="text-xs text-[var(--muted-foreground)]">
              {quantitySource.kind !== "quantity" && <GoalSourceLabel source={metricDescription(direction && goal.metric ? { source: goal.metric.source } : goal.metric)} />}
            </span>
          </div>
          {!direction && <><div className="progress-track h-2 overflow-hidden rounded-full">
            <div
              className="h-full rounded-full bg-[var(--primary)]"
              style={{ width: `${pct}%` }}
            />
          </div>
          <p className="mt-2 text-xs">
            时间进度 {timePct}% ·{" "}
            <span
              className={clsx(
                "font-semibold",
                time.label === "超前"
                  ? "text-[#2F9E63]"
                  : time.label === "落后"
                    ? "text-[#E05B8A]"
                    : "text-[var(--muted-foreground)]"
              )}
            >
              {time.label}
              {time.label !== "持平" ? ` ${deltaPct}%` : ""}
            </span>
          </p></>}
          {progress.note !== undefined && (
            <p className="mt-1 text-xs text-[var(--muted-foreground)]">
              {progress.note}
            </p>
          )}
        </Section>

        {!direction && monthly.some(m => m.count !== 0) && (
          <Section title="按月达成">
            <div className="grid grid-cols-4 gap-2 sm:grid-cols-6">
              {monthly.filter(m => m.count !== 0).map((m) => {
                return (
                  <div
                    key={m.month}
                    className="rounded-[10px] border border-[var(--border)] p-2 text-center"
                  >
                    <div className="text-[11px] text-[var(--muted-foreground)]">
                      {Number(m.month.slice(5))}月
                    </div>
                    <div
                      className="text-[13px] font-bold"
                    >
                      {m.count}
                    </div>
                  </div>
                );
              })}
            </div>
          </Section>
        )}

        {planItems.length > 0 && (
          <Section title="关联计划">
            <ul className="space-y-1.5">
              {planItems.map((p, i) => (
                <li key={`${p.rel}-${i}`} className="flex items-baseline gap-2 text-[13px]">
                  <span className="flex-none">
                    {STATE_ICON[p.state] ?? "☐"}
                  </span>
                  <span
                    className={clsx(
                      p.state === "done" &&
                        "text-[var(--muted-foreground)] line-through"
                    )}
                  >
                    {p.content}
                  </span>
                </li>
              ))}
            </ul>
          </Section>
        )}

          <Section id="contributions" title={quantitySource.kind === "quantity" ? `进度记录${quantityProgress?.unit ? `（${quantityProgress.unit}）` : ""}` : "贡献记录"}>
            <div className="space-y-3">
              {contributions.map((block) => (
                <div key={block.source}>
                  <p className="mb-1 text-[11px] font-semibold text-[var(--muted-foreground)]">
                    {KIND_LABEL[block.kind]} · <GoalSourceLabel source={block.source} />
                  </p>
                  <ul className="space-y-1.5">
                    {block.items.map((c, i) => (
                      <li key={`${c.date}-${i}`} className="flex items-baseline gap-2 text-[13px]">
                        <span className="flex-none text-[11px] text-[var(--muted-foreground)]">
                          {c.date}
                        </span>
                        <span>{c.text}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </Section>

        {/* 随记两域同构:共享 Daily notes 区存储,按域过滤展示(work-life-parity 修订) */}
        <GoalJournal key={goal.rel} goalRel={goal.rel} metricSource={goal.metric?.source} fullHistory domain={mode} />

        {goal.body.trim() !== "" && (
          <Section title="备注">
            <p className="whitespace-pre-wrap text-[13px]">{goal.body.trim()}</p>
          </Section>
        )}
      </div>
    </div>
  );
}
