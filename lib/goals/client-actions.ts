import type { ScopedMutator } from "swr";
import type { GoalItem } from "@/lib/hooks/useGoals";
import type { Domain } from "@/lib/mode";

export function goalDetailEndpoint(goal: Pick<GoalItem, "title" | "year">, domain: Domain): string {
  return `/api/goals/${encodeURIComponent(goal.title)}?year=${goal.year}&domain=${domain}`;
}

export async function archiveGoal(
  goal: Pick<GoalItem, "title" | "year" | "rel">,
  domain: Domain,
  mutate: ScopedMutator,
): Promise<void> {
  const response = await fetch(goalDetailEndpoint(goal, domain), {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ status: "archived" }),
  });
  const body = await response.json().catch(() => null) as { ok?: boolean; error?: string } | null;
  if (!response.ok || body?.ok !== true) {
    throw new Error(body?.error ?? (response.redirected ? "登录已失效，请重新登录后重试" : `归档失败: ${response.status}`));
  }
  await mutate<{ goals: GoalItem[] }>(`/api/goals?domain=${domain}`, current => current && ({
    ...current, goals: current.goals.map(item => item.rel === goal.rel ? { ...item, status: "archived" } : item),
  }), { revalidate: false });
}
