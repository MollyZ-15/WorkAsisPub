import type { Schedule } from "@/lib/plan-view";

export type { Schedule };
export type TaskState = "todo" | "done";
export type PlanOrigin = "quick" | "unscheduled" | "ai" | "pack" | "apple";
export interface GoalRef {
  rel: string;
  id?: string;
  disconnected?: boolean;
}
export interface TaskPlan {
  id: string;
  goal: GoalRef | null;
  parentId: string | null;
  title: string;
  notes: string;
  schedule: Schedule;
  /** Missing in older documents means false; deadline is schedule.end. */
  ddl?: boolean;
  state: TaskState;
  completedAt?: string;
  amount?: number;
  /** Explicit historical attribution; absence preserves completion-date semantics. */
  quantityDate?: string;
  /** Server-owned binding; absent on legacy tasks until an explicit new claim. */
  contribution?: { source: string };
  /** Persist the imported-event distinction even if its mapping later disappears. */
  importedEvent?: boolean;
  origin?: PlanOrigin;
  inPool?: boolean;
  /** 领取时打上的「来自冒险池」标记;放回池里时移除。 */
  fromPool?: boolean;
}
export interface NavigationOrder {
  categories: string[];
  goals: Record<string, { mode: "priority" | "custom"; rels: string[] }>;
}
export interface TaskbookDocument {
  version: 1;
  plans: TaskPlan[];
  order: NavigationOrder;
  receipts: Record<string, { payloadHash: string; at?: string; command?: TaskbookCommand }>;
}
export interface TaskbookSnapshot {
  document: TaskbookDocument;
  etag: string;
}
/** GET /api/taskbook 响应:snapshot + 已与苹果同步的 planId 列表 + 拉取自苹果日历事件的 planId 列表(事件不进逾期,完成状态仅本地)。 */
export type TaskbookResponse = TaskbookSnapshot & { appleSynced?: string[]; appleEvents?: string[] };
export type PlanEdit = Pick<TaskPlan, "title" | "notes" | "schedule" | "ddl" | "amount" | "quantityDate" | "goal">;
export type TaskbookCommand =
  | { kind: "create"; plan: TaskPlan }
  | { kind: "edit"; id: string; patch: Partial<PlanEdit> }
  | { kind: "state"; id: string; state: TaskState }
  | { kind: "completeBranch"; id: string }
  | { kind: "reopenBranch"; id: string }
  | { kind: "schedule"; changes: Array<{ id: string; schedule: Schedule }> }
  | { kind: "claim"; id: string; schedule: Schedule; goal: GoalRef | null }
  | { kind: "unclaim"; id: string }
  | { kind: "remove"; id: string }
  | { kind: "order"; order: NavigationOrder }
  | { kind: "reorder"; plans: TaskPlan[] };
export interface TaskbookMutation {
  operationId: string;
  expectedEtag: string;
  command: TaskbookCommand;
}

export class TaskbookDataError extends Error {
  readonly status = 422;
  constructor(message = "Invalid taskbook data") {
    super(message);
    this.name = "TaskbookDataError";
  }
}
export class TaskbookConflictError extends Error {
  readonly status = 409;
  constructor(message = "Taskbook changed; reload before retrying") {
    super(message);
    this.name = "TaskbookConflictError";
  }
}
