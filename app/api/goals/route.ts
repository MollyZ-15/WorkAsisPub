import dayjs from "dayjs";
import { isIconTint } from "@/components/ui/tints";
import { VaultStore } from "@/lib/vault/store";
import { progressForGoals } from "@/lib/goals/progress";
import {
  goalRel,
  readGoal,
  upsertGoal,
  createGoal,
  listGoals,
  renameGoal,
  type GoalInput,
  type GoalMetric,
  type GoalStatus,
} from "@/lib/goals/goals";
import { dbPath, vaultPath } from "@/lib/env";
import { saveGoalSetup, type GoalSetupOptions } from "@/lib/goals/setup";
import { parseMetricSource } from "@/lib/goals/metric-source";
import { parseDomainFilter, type Domain } from "@/lib/mode";

/** 目标接口不支持「跨域全貌」:缺省 life,all/非法值 400。 */
function requestDomain(url: string): Domain | Response {
  const domain = parseDomainFilter(new URL(url).searchParams.get("domain"));
  if (domain === null || domain === "all")
    return Response.json({ error: "Invalid domain" }, { status: 400 });
  return domain;
}

/**
 * work 域目标的能力白名单(work-life-parity D5):进度只认任务完成度(plans)
 * 与手动百分比(manual),或无指标;不支持习惯/数量/图书馆/FIRE 来源与贡献来源。
 */
function workGoalInputError(input: GoalInput): string | null {
  if (input.quantity) return "工作域不支持数量型行动";
  if (input.sources?.length) return "工作域不支持贡献来源";
  if (!input.metric) return null;
  const kind = parseMetricSource(input.metric.source).kind;
  if (kind !== "plans" && kind !== "manual")
    return "工作域目标进度仅支持任务完成度或手动百分比";
  return null;
}

function badRequest(message: string): Response {
  return Response.json({ error: message }, { status: 400 });
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const STATUSES: readonly GoalStatus[] = ["active", "done", "archived"];
const CONTRIBUTION_KINDS: ReadonlySet<string> = new Set(["habit", "quantity", "event"]);

function parseMetric(raw: unknown): GoalMetric | null | undefined {
  if (raw === undefined) return undefined; // 不提供 = 清除
  if (typeof raw !== "object" || raw === null) return null;
  const { source, target } = raw as Record<string, unknown>;
  if (typeof source !== "string" || source.trim() === "") return null;
  const s = source.trim();
  if (s !== "quantity:new" && parseMetricSource(s).kind === "unknown") return null;
  if (target !== undefined) {
    if (
      typeof target !== "number" ||
      !Number.isFinite(target) ||
      (target < 0 || (target === 0 && parseMetricSource(s).kind !== "habit"))
    ) {
      return null;
    }
    return { source: s, target };
  }
  return { source: s };
}

/**
 * 解析新建/编辑目标的请求体为 GoalInput;非法返回 null。
 * year 缺省今年;title 必填且不含路径分隔符。
 */
function parseGoalBody(body: unknown, existingMetric?: GoalMetric): GoalInput | null {
  if (typeof body !== "object" || body === null) return null;
  const b = body as Record<string, unknown>;
  let quantity: GoalInput["quantity"];
  if (b.quantity !== undefined) {
    const q = b.quantity as Record<string, unknown> | null;
    if (!q || typeof q.unit !== "string" || !q.unit.trim() || q.allowNegative !== undefined && typeof q.allowNegative !== "boolean") return null;
    if (q.habitId !== undefined && typeof q.habitId !== "string") return null;
    quantity = { unit: q.unit.trim(), allowNegative: q.allowNegative as boolean | undefined, ...(q.habitId !== undefined ? { habitId: q.habitId as string } : {}) };
  }
  if (b.iconTint !== undefined && !isIconTint(b.iconTint)) return null;

  if (typeof b.title !== "string" || b.title.trim() === "") return null;
  const title = b.title.trim();
  if (/[\\/]/.test(title)) return null;

  let year = dayjs().year();
  if (b.year !== undefined) {
    if (typeof b.year !== "number" || !Number.isInteger(b.year)) return null;
    year = b.year;
  }

  const dateField = (v: unknown): string | undefined | null => {
    if (v === undefined || v === "") return undefined;
    if (typeof v === "string" && DATE_RE.test(v)) return v;
    return null;
  };
  const start = dateField(b.start);
  const end = dateField(b.end);
  if (start === null || end === null) return null;

  let priority: number | undefined;
  if (b.priority !== undefined && b.priority !== 0) {
    if (
      typeof b.priority !== "number" ||
      !Number.isInteger(b.priority) ||
      b.priority < 1 ||
      b.priority > 3
    ) {
      return null;
    }
    priority = b.priority;
  }

  const rawMetric = b.metric as GoalMetric | undefined;
  const metric = rawMetric && existingMetric && rawMetric.source === existingMetric.source && rawMetric.target === existingMetric.target
    ? existingMetric : parseMetric(b.metric);
  if (metric === null) return null;

  // sources 为全量提交语义:缺省/空数组 = 清除;逐项校验 habit/quantity/event
  let sources: string[] | undefined;
  if (b.sources !== undefined) {
    if (!Array.isArray(b.sources)) return null;
    if (!b.sources.every((s) => typeof s === "string" && CONTRIBUTION_KINDS.has(parseMetricSource(s).kind))) return null;
    sources = b.sources.length > 0 ? (b.sources as string[]) : undefined;
  }

  let progress: number | undefined;
  if (b.progress !== undefined) {
    if (
      typeof b.progress !== "number" ||
      !Number.isFinite(b.progress) ||
      b.progress < 0 ||
      b.progress > 100
    ) {
      return null;
    }
    progress = b.progress;
  }

  const status: GoalStatus = STATUSES.includes(b.status as GoalStatus)
    ? (b.status as GoalStatus)
    : "active";

  if (b.mode !== undefined && b.mode !== "metric" && b.mode !== "direction")
    return null;

  return {
    year,
    title,
    ...(quantity ? { quantity } : {}),
    ...(typeof b.icon === "string" && b.icon !== "" ? { icon: b.icon } : {}),
    ...(isIconTint(b.iconTint) ? { iconTint: b.iconTint } : {}),
    ...(typeof b.category === "string" && b.category.trim() !== ""
      ? { category: b.category.trim() }
      : {}),
    ...(priority !== undefined ? { priority } : {}),
    ...(typeof b.reward === "string" && b.reward.trim() !== ""
      ? { reward: b.reward.trim() }
      : {}),
    status,
    ...(b.mode !== undefined ? { mode: b.mode as "metric" | "direction" } : {}),
    ...(start !== undefined ? { start } : {}),
    ...(end !== undefined ? { end } : {}),
    ...(metric !== undefined ? { metric } : {}),
    ...(sources !== undefined ? { sources } : {}),
    ...(progress !== undefined ? { progress } : {}),
  };
}

/** GET /api/goals — 全部目标 + 实时进度(habit/quantity 经 SQLite 索引)。 */
export async function GET(request: Request) {
  const domain = requestDomain(request.url);
  if (domain instanceof Response) return domain;
  const store = new VaultStore(vaultPath());
  const { goals: listed, parseErrors } = await listGoals(store, domain);
  if (new URL(request.url).searchParams.get("view") === "options") {
    return Response.json({ parseErrors, goals: listed.map(({ rel, title, status, taskbookGoalId, metric }) => ({
      rel, title, status, taskbookGoalId, metric,
    })) });
  }
  const today = dayjs().format("YYYY-MM-DD");
  const goals = await progressForGoals(store, dbPath(), listed, today, domain);
  return Response.json({
    parseErrors,
    goals: goals.map(({ goal, progress }) => ({
      ...goal,
      // goal.progress 是 manual 来源的手动百分比,改名让位给实时计算进度
      manualProgress: goal.progress,
      progress,
    })),
  });
}

/** POST /api/goals — 新建目标;同年同名视为重复。 */
export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return badRequest("请求体须为 JSON");
  }
  const input = parseGoalBody(body);
  if (input === null) return badRequest("请求字段非法(检查 title/metric/日期格式)");
  const domain = requestDomain(request.url);
  if (domain instanceof Response) return domain;
  if (domain === "work") {
    const error = workGoalInputError(input);
    if (error !== null) return badRequest(error);
  }

  const store = new VaultStore(vaultPath());
  const rel = goalRel(input.year, input.title, domain);
  try {
    const setup = (body as { setup?: GoalSetupOptions }).setup;
    if (setup) {
      const result = await saveGoalSetup(store, { ...setup, input, editing: false }, domain);
      return Response.json(result, { status: result.stage === "complete" ? 200 : 409 });
    }
    if ((await readGoal(store, rel)) !== null) return badRequest("目标已存在(编辑请用 PUT)");
    await createGoal(store, input, domain);
  }
  catch (error) { return Response.json({ error: (error as Error).message }, { status: "status" in (error as object) ? (error as { status: number }).status : 400 }); }
  return Response.json({ rel });
}

/** PUT /api/goals — 编辑目标(originalTitle 与 title 不同即为改名,先搬文件再走保存)。 */
export async function PUT(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return badRequest("请求体须为 JSON");
  }
  const originalTitle = (body as { originalTitle?: unknown }).originalTitle;
  if (originalTitle !== undefined && typeof originalTitle !== "string")
    return badRequest("originalTitle 须为字符串");
  const identity = parseGoalBody({
    ...(body as object),
    metric: undefined,
    ...(typeof originalTitle === "string" ? { title: originalTitle } : {}),
  });
  if (!identity) return badRequest("Invalid goal identity");
  const domain = requestDomain(request.url);
  if (domain instanceof Response) return domain;
  const store = new VaultStore(vaultPath());
  const existing = (await listGoals(store, domain)).goals.find(goal => goal.year === identity.year && goal.title === identity.title) ?? null;
  const input = parseGoalBody(body, existing?.metric);
  if (input === null) return badRequest("请求字段非法(检查 title/metric/日期格式)");
  if (domain === "work") {
    const error = workGoalInputError(input);
    if (error !== null) return badRequest(error);
  }

  const rel = existing?.rel ?? goalRel(input.year, input.title, domain);
  if (existing === null) {
    return badRequest("目标不存在(新建请用 POST)");
  }
  try {
    if (typeof originalTitle === "string" && originalTitle !== input.title)
      await renameGoal(store, input.year, originalTitle, input.title, domain);
    const setup = (body as { setup?: GoalSetupOptions }).setup;
    if (setup) {
      const result = await saveGoalSetup(store, { ...setup, input, editing: true }, domain);
      return Response.json(result, { status: result.stage === "complete" ? 200 : 409 });
    }
    await upsertGoal(store, input, { mustExist: true }, domain);
  }
  catch (error) { return Response.json({ error: (error as Error).message }, { status: "status" in (error as object) ? (error as { status: number }).status : 400 }); }
  return Response.json({ rel });
}
