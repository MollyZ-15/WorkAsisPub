"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import useSWR, { useSWRConfig } from "swr";
import type { HabitViewItem as HabitStatsView } from "@/lib/habits/view";
import type { HabitDefinition, HabitFreq, HabitSaveResult } from "@/lib/habits/definitions";
import { createHabitFactWriter } from "@/lib/habits/client-facts";
import { publishHabitFacts, refreshTaskbook } from "./refreshTaskbook";

export type HabitViewItem = HabitStatsView & Pick<HabitDefinition, "weekdays" | "monthdays">;
interface HabitsResponse { habits: HabitViewItem[] }
export interface HabitDefPayload {
  name?: string;
  icon?: string;
  iconTint?: string;
  freq?: HabitFreq;
  archived?: boolean;
  promptForNote?: boolean;
  weekdays?: number[];
  monthdays?: number[];
  quantity?: string;
  operationId?: string;
  expected?: Record<string, unknown>;
}

export function useHabitDefinitions(enabled = true) {
  return useSWR<{ habits: HabitDefinition[] }>(enabled ? "/api/habits/definitions" : null, async (url: string) => {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`请求失败: ${res.status}`);
    return res.json();
  });
}

/** date 传 null 时整体空转(不取数,habits 为空)——work 域没有习惯打卡。 */
export function useHabits(date: string | null) {
  const schedule = useHabitDefinitions(date !== null);
  const router = useRouter();
  const { mutate } = useSWRConfig();
  const [writeFact] = useState(() => createHabitFactWriter());
  const definitions = useRef(new Map<string, HabitDefPayload>());
  const key = date === null ? null : `/api/habits?date=${date}`;
  const { data, error, isLoading } = useSWR<HabitsResponse>(
    key,
    async (url: string) => {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`请求失败: ${res.status}`);
      return res.json();
    },
  );
  const refresh = () => refreshTaskbook(mutate, () => router.refresh());
  const accept = async (result: { habits?: HabitStatsView[] }) => {
    if (date !== null) await publishHabitFacts(mutate, () => router.refresh(), date, result);
  };
  const check = (name: string, note?: string) => date !== null && writeFact({
    name, date, done: true,
    expectedValue: data?.habits.find(h => h.id === name)?.doneToday ?? false,
    ...(note !== undefined ? { note } : {}),
  }, accept);
  const uncheck = (name: string) => date !== null && writeFact({
    name, date, done: false,
    expectedValue: data?.habits.find(h => h.id === name)?.doneToday ?? true,
  }, accept);
  const saveNote = (name: string, note: string) => date !== null && writeFact({ name, date, noteOnly: true, note }, accept);
  async function saveDefinition(payload: HabitDefPayload, editName?: string, onResult?: (result: HabitSaveResult) => void): Promise<void> {
    const key = JSON.stringify([editName, payload]);
    const attempt = definitions.current.get(key) ?? { ...payload, operationId: payload.operationId ?? crypto.randomUUID() };
    definitions.current.set(key, attempt);
    const res = await fetch(editName !== undefined
      ? `/api/habits/definitions/${encodeURIComponent(editName)}`
      : "/api/habits/definitions", {
      method: editName !== undefined ? "PUT" : "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(attempt),
    });
    if (!res.ok) {
      const body = await res.json().catch(() => null);
      if (res.status >= 400 && res.status < 500) definitions.current.delete(key);
      throw Object.assign(new Error(body?.error ?? `保存失败: ${res.status}`), { status: res.status });
    }
    const body = await res.json();
    if (onResult) {
      if (typeof body.result?.name !== "string" || typeof body.result?.id !== "string") throw new Error("习惯保存结果缺失，请重试原操作");
      onResult(body.result);
    }
    await refresh();
    definitions.current.delete(key);
  }
  const habits: HabitViewItem[] = (data?.habits ?? []).map(h => {
    const def = schedule.data?.habits.find(d => d.id === h.id);
    return { ...h, ...(def ? { weekdays: def.weekdays, monthdays: def.monthdays } : {}) };
  });
  return { habits, definitions: schedule.data?.habits ?? [], error: error ?? schedule.error, isLoading: isLoading || schedule.isLoading, check, uncheck, saveNote, saveDefinition };
}
