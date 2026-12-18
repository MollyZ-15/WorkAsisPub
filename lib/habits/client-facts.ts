import type { HabitViewItem } from "./view";

export type HabitFactRequest = { name: string; date: string; expectedValue?: boolean } & (
  { done: boolean; note?: string; noteOnly?: false } |
  { noteOnly: true; note: string; done?: never }
);

type HabitFactRefresh = (result: { habits?: HabitViewItem[] }) => Promise<void>;

/** One pending logical action per habit/day; lost responses retain their receipt. */
export function createHabitFactWriter(onChange?: () => void) {
  const pending = new Map<string, HabitFactRequest & { operationId: string }>();
  const busy = new Set<string>();
  const write = async (input: HabitFactRequest, refresh?: HabitFactRefresh): Promise<void> => {
    const key = JSON.stringify([input.name, input.date]);
    if (busy.has(key)) throw new Error("Habit action is pending");
    const previous = pending.get(key);
    if (previous && (previous.done !== input.done || previous.note !== input.note || previous.noteOnly !== input.noteOnly)) throw new Error("Previous habit action is pending; retry it before changing state");
    const payload = previous ?? { ...input, operationId: crypto.randomUUID() };
    pending.set(key, payload);
    busy.add(key);
    try {
      const response = await fetch("/api/habits", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });
      const data = await response.json();
      if (!response.ok) {
        if (response.status >= 400 && response.status < 500) pending.delete(key);
        throw new Error(data.error ?? `Habit save failed: ${response.status}`);
      }
      await refresh?.(data);
      pending.delete(key);
    } finally { busy.delete(key); onChange?.(); }
  };
  return Object.assign(write, {
    pendingDates: (name: string) => [...pending.values()].filter(input => input.name === name).map(input => input.date),
    retry: async (name: string, date: string, refresh?: HabitFactRefresh) => {
      const payload = pending.get(JSON.stringify([name, date]));
      if (payload) await write(payload, refresh);
    },
  });
}
