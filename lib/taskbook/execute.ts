import { tryAppDbPath } from "@/lib/env";
import { goalRelPattern } from "@/lib/domain-data";
import { listEventPlanIds } from "@/lib/caldav/mapping";
import { caldavPushNow } from "@/lib/caldav/push";
import { readGoal } from "@/lib/goals/goals";
import type { Domain } from "@/lib/mode";
import type { VaultStore } from "@/lib/vault/store";
import { mutateTaskbook, readTaskbook } from "./store";
import { validatePlans } from "./tree";
import {
  TaskbookConflictError,
  TaskbookDataError,
  type TaskbookMutation,
} from "./types";

/** Common application operation: UI, DSH and MCP share goal validation and sync. */
export async function executeTaskbookMutation(
  store: VaultStore,
  mutation: TaskbookMutation,
  domain: Domain,
) {
  if (mutation?.command?.kind === "create") {
    const snapshot = await readTaskbook(store, domain);
    if (!Object.hasOwn(snapshot.document.receipts, mutation.operationId)) {
      if (
        typeof mutation.operationId !== "string" ||
        !mutation.operationId.trim() ||
        typeof mutation.expectedEtag !== "string"
      )
        throw new TaskbookDataError("Invalid mutation");
      if (mutation.expectedEtag !== snapshot.etag)
        throw new TaskbookConflictError();
      const plan = mutation.command.plan;
      validatePlans([...snapshot.document.plans, plan]);
      const parent = snapshot.document.plans.find(
        (p) => p.id === plan.parentId,
      );
      for (const ref of [plan.goal, parent?.goal]) {
        if (!ref) continue;
        if (ref.disconnected || !goalRelPattern(domain).test(ref.rel))
          throw new TaskbookDataError("Invalid or disconnected goal reference");
        const goal = await readGoal(store, ref.rel);
        if (!goal || goal.taskbookGoalId !== ref.id)
          throw new TaskbookDataError(
            "Goal reference no longer matches an existing goal",
          );
      }
    }
  }
  const file = tryAppDbPath();
  const events = new Set(
    file && domain === "life" ? listEventPlanIds(file) : [],
  );
  const result = await mutateTaskbook(
    store,
    mutation,
    new Date().toISOString(),
    events,
    domain === "work" ? null : undefined,
    false,
    domain,
  );
  const command = mutation.command;
  const ids =
    command.kind === "create"
      ? [command.plan.id]
      : command.kind === "schedule"
        ? command.changes.map((c) => c.id)
        : command.kind === "order" || command.kind === "reorder"
          ? []
          : [command.id];
  if (domain === "life") {
    // 导入事件的完成状态仅本地,不走即时推送;snapshotHash 由下一轮 reconcile 的 stateOnly 通路吸收(见 lib/caldav/sync.ts)。
    const pushIds = ids.filter((id) => !events.has(id));
    if (pushIds.length) void caldavPushNow(pushIds).catch(() => {});
  }
  return result;
}
