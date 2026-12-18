"use client";

import { useCallback } from "react";
import { useRouter } from "next/navigation";
import useSWR, { useSWRConfig } from "swr";
import { refreshTaskbook } from "./refreshTaskbook";
import type { GoalInput, GoalStatus } from "@/lib/goals/goals";
import type { Domain } from "@/lib/mode";

/** GET /api/goals 返回的单条目标(读写层字段 + 实时进度)。 */
export interface GoalItem {
  rel: string;
  taskbookPolicy?: "v1";
  taskbookGoalId?: string;
  year: number;
  title: string;
  icon?: string;
  iconTint?: string;
  category?: string;
  priority?: number;
  reward?: string;
  status: GoalStatus;
  start?: string;
  end?: string;
  metric?: { source: string; target?: number };
  /** 贡献来源声明(spec §9):habit:X / quantity:X / event:type 列表 */
  sources?: string[];
  /** 目标模式：metric（默认）或 direction（无达标线，只累计事实） */
  mode?: "metric" | "direction";
  /** manual 来源的手动百分比(0-100);其他来源无此字段 */
  manualProgress?: number;
  progress: { value: number; current: number; target: number; note?: string };
}

interface GoalsResponse {
  goals: GoalItem[];
}

export type GoalOption = Pick<GoalItem, "rel" | "title" | "status" | "taskbookGoalId" | "metric">;

const fetcher = async (url: string): Promise<GoalsResponse> => {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`请求失败: ${res.status}`);
  return (await res.json()) as GoalsResponse;
};

export function useGoalOptions(domain: Domain, enabled = true): GoalOption[] {
  const { data } = useSWR<{ goals: GoalOption[] }>(enabled ? `/api/goals?domain=${domain}&view=options` : null, fetcher);
  return data?.goals ?? [];
}

export function useGoals(domain: Domain = "life", enabled = true) {
  const router = useRouter();
  const { mutate } = useSWRConfig();
  const api = `/api/goals?domain=${domain}`;
  const { data, error, isLoading, mutate: refresh } = useSWR<GoalsResponse>(
    enabled ? api : null,
    fetcher
  );

  const save = useCallback(
    async (input: GoalInput & { originalTitle?: string }, editing: boolean) => {
      const res = await fetch(api, {
        method: editing ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as {
          error?: string;
        } | null;
        throw new Error(body?.error ?? `保存失败: ${res.status}`);
      }
      await refreshTaskbook(mutate, () => router.refresh());
    },
    [mutate, router, api]
  );

  const setCategory = useCallback(
    async (goal: GoalItem, category: string) => {
      const res = await fetch(
        `/api/goals/${encodeURIComponent(goal.title)}?year=${goal.year}&domain=${domain}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ category }),
        }
      );
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as {
          error?: string;
        } | null;
        throw new Error(body?.error ?? `保存失败: ${res.status}`);
      }
      await mutate(api);
    },
    [mutate, api, domain]
  );

  return { goals: data?.goals ?? [], error, isLoading, save, setCategory, refresh };
}
