"use client";

import { useCallback, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { createHabitFactWriter } from "@/lib/habits/client-facts";
import { refreshTaskbook } from "./refreshTaskbook";
import useSWR, { useSWRConfig } from "swr";
import type { HabitDetailView } from "@/lib/habits/detail";
import type { StatsRange } from "@/lib/stats/habits";
import type { HabitDefPayload } from "./useHabits";
import { useHabitDefinitions } from "./useHabits";

export type { HabitDetailView };

const fetcher = async (url: string): Promise<HabitDetailView> => {
  const res = await fetch(url);
  if (res.status === 404) throw new Error("习惯不存在");
  if (!res.ok) throw new Error(`请求失败: ${res.status}`);
  return (await res.json()) as HabitDetailView;
};

async function readError(res: Response, fallback: string): Promise<Error> {
  const body = (await res.json().catch(() => null)) as {
    error?: string;
  } | null;
  return new Error(body?.error ?? `${fallback}: ${res.status}`);
}

/**
 * 习惯详情。check/uncheck 支持任意过去日期（补卡），
 * 成功后重拉详情（统计/热力图/强度分均已含本次变化）。
 */
export function useHabitDetail(name: string, range: StatsRange, anchor?: string) {
  const definitions = useHabitDefinitions();
  // anchor = 日历正在浏览的月份（YYYY-MM），统计跟随该月；缺省为当前
  const key = `/api/habits/${encodeURIComponent(name)}?range=${range}${anchor ? `&anchor=${anchor}` : ""}`;
  // range 在 key 里，切换月/季/年会换 key；保留上一份数据避免整页退回加载态闪烁。
  const { data, error, isLoading } = useSWR<HabitDetailView>(
    key,
    fetcher,
    { keepPreviousData: true }
  );
  const { mutate: globalMutate } = useSWRConfig();
  const router = useRouter();
  const [writeFact] = useState(() => createHabitFactWriter());
  const edits = useRef(new Map<string, HabitDefPayload>());

  /** 归档/恢复/删除后重拉打卡列表及定义列表。 */
  const revalidateLists = useCallback(
    () =>
      refreshTaskbook(globalMutate, () => router.refresh()),
    [globalMutate, router]
  );

  const check = useCallback(
    async (date: string, note?: string) => {
      await writeFact({ name, date, done: true, expectedValue: data?.history.some(h => h.date === date && h.done) ?? false, ...(note !== undefined ? { note } : {}) }, revalidateLists);
    },
    [name, data, writeFact, revalidateLists]
  );

  const uncheck = useCallback(
    async (date: string) => {
      await writeFact({ name, date, done: false, expectedValue: data?.history.some(h => h.date === date && h.done) ?? true }, revalidateLists);
    },
    [name, data, writeFact, revalidateLists]
  );

  const saveDefinition = useCallback(
    async (payload: HabitDefPayload) => {
      const key = JSON.stringify(payload);
      const attempt = edits.current.get(key) ?? { ...payload, operationId: payload.operationId ?? crypto.randomUUID() };
      edits.current.set(key, attempt);
      const res = await fetch(
        `/api/habits/definitions/${encodeURIComponent(name)}`,
        {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(attempt),
        }
      );
      if (!res.ok) {
        if (res.status >= 400 && res.status < 500) edits.current.delete(key);
        throw await readError(res, "保存失败");
      }
      await revalidateLists();
      edits.current.delete(key);
    },
    [name, revalidateLists]
  );

  const setArchived = useCallback(
    async (archived: boolean) => {
      await saveDefinition({ archived, expected: { archived: data?.archived ? true : null } });
    },
    [saveDefinition, data]
  );

  const remove = useCallback(async () => {
    const res = await fetch(
      `/api/habits/definitions/${encodeURIComponent(name)}`,
      { method: "DELETE" }
    );
    if (!res.ok) throw await readError(res, "删除失败");
    await revalidateLists();
  }, [name, revalidateLists]);

  const def = definitions.data?.habits.find(d => d.id === name);
  const detail = data && { ...data, ...(def ? { weekdays: def.weekdays, monthdays: def.monthdays } : {}) };
  return { detail, error: error ?? definitions.error, isLoading: isLoading || definitions.isLoading, check, uncheck, saveDefinition, setArchived, remove };
}
