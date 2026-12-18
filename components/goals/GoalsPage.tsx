"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ChevronLeft, Plus } from "lucide-react";
import { useGoals, type GoalItem } from "@/lib/hooks/useGoals";
import { modeFromPathname, modeHome, modePath } from "@/lib/mode";
import GoalCard from "@/components/goals/GoalCard";
import GoalFormDialog from "@/components/goals/GoalFormDialog";
import CollectionHeader, { CollectionSearch, collectionAction } from "@/components/ui/CollectionHeader";
import { useCollectionQuery } from "@/lib/hooks/useCollectionQuery";

const UNCATEGORIZED = "未分类";

export default function GoalsPage() {
  /** 本组件同时服务 /goals 与 /work/goals——域由地址决定(work-life-parity D3)。 */
  const mode = modeFromPathname(usePathname());
  const { goals, error, isLoading, save, refresh } = useGoals(mode);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<GoalItem | undefined>(undefined);
  const { params, set } = useCollectionQuery();
  const dashboard = modeHome(mode);
  const taskbook = modePath(mode, "/taskbook");
  const requestedReturn = params.get("returnTo");
  const returnHref = requestedReturn === dashboard || requestedReturn?.startsWith(`${taskbook}?`) ? requestedReturn : taskbook;
  const query = params.get("q") ?? "";
  const search = query.trim().toLocaleLowerCase();
  const matched = useMemo(() => goals.filter(g => !search || [g.title, g.category ?? "", String(g.year)].some(value => value.toLocaleLowerCase().includes(search))), [goals, search]);
  const archived = matched.filter(g => g.status === "archived");

  /** 分类内进行中在前,再按星标排序;未分类沉底。 */
  const groups = useMemo(() => {
    const map = new Map<string, GoalItem[]>();
    for (const g of matched) {
      if (g.status === "archived") continue;
      const key = g.category ?? UNCATEGORIZED;
      const list = map.get(key) ?? [];
      list.push(g);
      map.set(key, list);
    }
    for (const list of map.values()) {
      list.sort(
        (a, b) => Number(a.status === "done") - Number(b.status === "done") || (b.priority ?? 0) - (a.priority ?? 0) || a.title.localeCompare(b.title)
      );
    }
    const entries = [...map.entries()].sort(([a], [b]) =>
      a === UNCATEGORIZED ? 1 : b === UNCATEGORIZED ? -1 : a.localeCompare(b)
    );
    return entries;
  }, [matched]);

  const categories = useMemo(
    () =>
      [
        ...new Set(
          goals.map((g) => g.category).filter((c): c is string => c !== undefined)
        ),
      ].sort(),
    [goals]
  );

  return (
    <div className="w-full">
      <CollectionHeader title="全部目标">
        <button
          type="button"
          onClick={() => {
            setEditing(undefined);
            setFormOpen(true);
          }}
          className={collectionAction}
        >
          <Plus size={14} strokeWidth={2.5} /> 新建目标
        </button>
      </CollectionHeader>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <Link href={returnHref} className="inline-flex min-h-9 items-center gap-1 rounded-lg text-sm text-[var(--muted-foreground)] hover:text-[var(--foreground)]">
          <ChevronLeft size={16} /> {returnHref === dashboard ? "返回首页" : "返回任务书"}
        </Link>
        <CollectionSearch label="搜索目标" value={query} onChange={value => set("q", value)} />
        {!isLoading && error === undefined && (
          <div className="flex gap-3 text-xs tabular-nums text-[var(--muted-foreground)]">
            <span>进行中 {matched.filter(g => g.status === "active").length}</span>
            <span>已完成 {matched.filter(g => g.status === "done").length}</span>
          </div>
        )}
      </div>

      {isLoading && (
        <p role="status" className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-8 text-center text-sm text-[var(--muted-foreground)]">加载中…</p>
      )}
      {error !== undefined && (
        <p role="alert" className="rounded-2xl border border-[var(--border)] p-6 text-sm text-red-500">目标加载失败。<button type="button" className="ml-2 underline" onClick={() => void refresh()}>重试</button></p>
      )}
      {!isLoading && error === undefined && groups.length === 0 && (!search || !archived.length) && (
        <p className="rounded-2xl border border-dashed border-[var(--border)] bg-[var(--card)] px-6 py-12 text-center text-sm text-[var(--muted-foreground)]">
          {search ? "没有匹配的目标。" : "还没有正在追踪的目标，点「新建目标」开始。"}
        </p>
      )}

      {groups.map(([category, list]) => (
        <section key={category} className="mb-6">
          <h2 className="mb-2.5 flex items-center gap-2 px-1 text-xs font-semibold">
            {category}<span className="text-[10px] font-normal tabular-nums text-[var(--muted-foreground)]">{list.length} 个目标</span>
          </h2>
          <div className="overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--card)]">
            <div aria-hidden="true" className="hidden grid-cols-[minmax(0,1fr)_44px_130px_180px_44px] gap-x-4 border-b border-[var(--border)] bg-[var(--muted)]/40 px-4 py-2 text-[10px] text-[var(--muted-foreground)] lg:grid">
              <span>目标 / 年份</span><span>优先级</span><span>奖励</span><span>进度</span><span className="text-center">编辑</span>
            </div>
            <ul className="divide-y divide-[var(--border)]">
            {list.map((g) => (
              <li key={g.rel}>
              <GoalCard
                goal={g}
                onEdit={() => {
                  setEditing(g);
                  setFormOpen(true);
                }}
              />
              </li>
            ))}
            </ul>
          </div>
        </section>
      ))}

      {!isLoading && error === undefined && (
        <details open={search ? archived.length > 0 : undefined} className="mt-8 border-t border-[var(--border)] px-1 pt-4">
          <summary className="cursor-pointer py-2 text-xs font-semibold text-[var(--muted-foreground)]">
            已归档 ({archived.length})
          </summary>
          <ul className="mt-3 space-y-2">
            {archived.map((g) => (
              <li key={g.rel}>
                <Link href={modePath(mode, `/goals/${encodeURIComponent(g.title)}?year=${g.year}`)} className="block rounded-lg py-2 text-xs text-[var(--muted-foreground)] hover:text-[var(--primary)] hover:underline [overflow-wrap:anywhere]">
                  {g.title} · {g.year}
                </Link>
              </li>
            ))}
          </ul>
        </details>
      )}

      {formOpen && (
        <GoalFormDialog
          initial={editing}
          categories={categories}
          onClose={() => setFormOpen(false)}
          onSave={save}
        />
      )}
    </div>
  );
}
