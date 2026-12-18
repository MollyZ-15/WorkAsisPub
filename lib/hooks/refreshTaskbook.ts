"use client";

import type { ScopedMutator } from "swr";
import type { Domain } from "../mode";
import type { HabitViewItem } from "../habits/view";

type AcknowledgedChange = { kind: "plan" | "habit"; key: string; domain: Domain };

export async function publishHabitFacts(mutate: ScopedMutator, refresh: () => void, date: string, result: { habits?: HabitViewItem[] }) {
  if (!Array.isArray(result.habits)) {
    await refreshTaskbook(mutate, refresh);
    return;
  }
  const key = `/api/habits?date=${date}`;
  await mutate(key, { habits: result.habits }, { revalidate: false });
  void refreshTaskbook(mutate, refresh, { kind: "habit", key, domain: "life" }).catch(() => {});
}

/** Revalidate taskbook and its consumers in the current SWR provider, plus RSCs. */
export async function refreshTaskbook(
  mutate: ScopedMutator,
  refresh: () => void,
  change?: AcknowledgedChange,
): Promise<void> {
  refresh();
  await mutate(
    (key) => {
      if (typeof key !== "string" || key === change?.key) return false;
      const scope = /^\/api\/(taskbook|goals|habits|dashboard|achievements|encouragement)(?:[/?]|$)/.exec(key)?.[1];
      if (!scope) return false;
      if (!change) return true;
      if (scope === "taskbook" || key.startsWith("/api/habits/definitions")) return false;
      if (scope === "habits") return change.kind === "habit";
      if (scope === "encouragement") return change.domain === "life";
      const params = new URLSearchParams(key.split("?")[1]);
      if (scope === "goals" && params.get("view") === "options") return false;
      const domain = params.get("domain") ?? "life";
      return domain === change.domain || domain === "all";
    },
    undefined,
    // Keep cards visible until revalidation supplies fresh data.
    { revalidate: true, populateCache: false },
  );
}
