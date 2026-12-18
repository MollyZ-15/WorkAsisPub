"use client";

import useSWR from "swr";
import type { EventRow } from "@/lib/stats/events";

export type EventItem = EventRow;

export interface EventFactRequest {
  action: "add" | "update" | "delete";
  id: string;
  /** add/update: = start 对应日记；delete: = fromDate 日记。 */
  date: string;
  type?: string;
  title?: string;
  start?: string;
  end?: string;
  people?: string[];
  note?: string;
  fromDate?: string;
  goalRel?: string;
  goalId?: string;
}

/** One pending logical action per event id; lost responses retain their receipt for safe retry. */
export function createEventFactWriter() {
  const pending = new Map<string, EventFactRequest & { operationId: string }>();
  const busy = new Set<string>();
  return async (input: EventFactRequest, refresh?: () => Promise<void>): Promise<void> => {
    const key = input.id;
    if (busy.has(key)) throw new Error("Event action is pending");
    const payload = pending.get(key) ?? { ...input, operationId: crypto.randomUUID() };
    pending.set(key, payload);
    busy.add(key);
    try {
      const response = await fetch("/api/events", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });
      const data = await response.json();
      if (!response.ok) {
        if (response.status >= 400 && response.status < 500) pending.delete(key);
        throw new Error(data.error ?? `Event save failed: ${response.status}`);
      }
      await refresh?.();
      pending.delete(key);
    } finally { busy.delete(key); }
  };
}

/** 与区间 [from, to] 有交集的事件（含 days/ongoing），SWR key 为 /api/events?from=..&to=..。 */
export function useEvents(from: string, to: string) {
  const { data, error, isLoading, mutate } = useSWR<{ events: EventItem[] }>(
    `/api/events?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
    async (url: string) => {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`请求失败: ${res.status}`);
      return res.json();
    },
  );
  return { events: data?.events ?? [], error, isLoading, refresh: mutate };
}
