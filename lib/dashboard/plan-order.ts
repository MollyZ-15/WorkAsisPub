import type { Domain } from "@/lib/mode";

export type DashboardDropPosition = "before" | "after";

const STORAGE_PREFIX = "workasis:dashboard-plan-order:";

export function dashboardPlanOrderKey(domain: Domain): string {
  return `${STORAGE_PREFIX}${domain}`;
}

function localStorageOrNull(): Storage | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** 首页排序是浏览器偏好，不写 taskbook，因此任务书里的计划顺序保持原样。 */
export function readDashboardPlanOrder(domain: Domain): string[] {
  try {
    const value = JSON.parse(
      localStorageOrNull()?.getItem(dashboardPlanOrderKey(domain)) ?? "null",
    );
    if (!Array.isArray(value)) return [];
    return [
      ...new Set(
        value.filter(
          (id): id is string => typeof id === "string" && id.length > 0,
        ),
      ),
    ];
  } catch {
    return [];
  }
}

export function writeDashboardPlanOrder(
  domain: Domain,
  planIds: readonly string[],
): void {
  try {
    localStorageOrNull()?.setItem(
      dashboardPlanOrderKey(domain),
      JSON.stringify(planIds),
    );
  } catch {
    // Optional preference; private browsing and full storage must not break the list.
  }
}

/** 按首页偏好排序；偏好里没有的新计划按任务书原顺序接在后面。 */
export function applyDashboardPlanOrder<T extends { id: string }>(
  plans: readonly T[],
  order: readonly string[],
): T[] {
  const rank = new Map<string, number>();
  for (const id of order) {
    if (!rank.has(id)) rank.set(id, rank.size);
  }
  return plans
    .map((plan, index) => ({ plan, index, rank: rank.get(plan.id) }))
    .sort(
      (a, b) =>
        (a.rank ?? Number.MAX_SAFE_INTEGER) -
          (b.rank ?? Number.MAX_SAFE_INTEGER) || a.index - b.index,
    )
    .map(({ plan }) => plan);
}

/**
 * 只把当前可见的未完成项换进它们在完整列表里的原槽位。
 * 其他日期、逾期项和已完成项的相对位置都不受影响。
 */
export function reorderDashboardPlanIds(
  allIds: readonly string[],
  visibleIds: readonly string[],
  draggedId: string,
  targetId: string,
  position: DashboardDropPosition,
): string[] {
  const all = [...allIds];
  const visible = new Set(visibleIds);
  if (
    draggedId === targetId ||
    !visible.has(draggedId) ||
    !visible.has(targetId) ||
    !all.includes(draggedId) ||
    !all.includes(targetId)
  )
    return all;

  const reorderedVisible = visibleIds.filter((id) => id !== draggedId);
  const targetIndex = reorderedVisible.indexOf(targetId);
  if (targetIndex < 0) return all;
  reorderedVisible.splice(
    position === "after" ? targetIndex + 1 : targetIndex,
    0,
    draggedId,
  );

  const slots = all
    .map((id, index) => (visible.has(id) ? index : -1))
    .filter((index) => index >= 0);
  if (slots.length !== reorderedVisible.length) return all;
  slots.forEach((slot, index) => {
    all[slot] = reorderedVisible[index];
  });
  return all;
}

/** 已完成项始终沉底，但各自保留相对顺序；取消完成后回到原首页排序位置。 */
export function sortCompletedLast<T extends { state: "todo" | "done" }>(
  plans: readonly T[],
): T[] {
  return [
    ...plans.filter((plan) => plan.state !== "done"),
    ...plans.filter((plan) => plan.state === "done"),
  ];
}
