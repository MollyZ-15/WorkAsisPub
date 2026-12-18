"use client";

import useSWR from "swr";
import type { HabitPeriodSummary } from "@/lib/habits/period-summary";

export function useHabitPeriodSummary(from: string, to: string) {
  const result = useSWR<HabitPeriodSummary>(
    `/api/habits/summary?${new URLSearchParams({ from, to })}`,
    async (url: string) => {
      const response = await fetch(url);
      if (!response.ok) throw new Error(`请求失败: ${response.status}`);
      return response.json();
    },
    { keepPreviousData: false },
  );
  const data = result.data?.from === from && result.data?.to === to ? result.data : undefined;
  return { ...result, data, isLoading: result.isLoading || (!data && !result.error) };
}
