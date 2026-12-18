import dayjs from "dayjs";
import { VaultStore } from "@/lib/vault/store";
import { deleteGoal, listGoals, parseGoal, updateGoalCategory, updateGoalStatus, validateGoalIdentifier } from "@/lib/goals/goals";
import { goalDetail } from "@/lib/goals/detail";
import { createHash } from "node:crypto";
import { dbPath, vaultPath } from "@/lib/env";
import { parseDomainFilter, type Domain } from "@/lib/mode";

/** 目标接口不支持「跨域全貌」:缺省 life,all/非法值 400。 */
function requestDomain(url: string): Domain | Response {
  const domain = parseDomainFilter(new URL(url).searchParams.get("domain"));
  if (domain === null || domain === "all")
    return Response.json({ error: "Invalid domain" }, { status: 400 });
  return domain;
}

// Share a write queue across lifecycle requests for the same vault.
const stores = new Map<string, VaultStore>();

async function mutateGoal(
  request: Request,
  { params }: { params: Promise<{ title: string }> }
) {
  const { title } = await params;
  const years = new URL(request.url).searchParams.getAll("year");
  const year = years.length === 0 ? dayjs().year() : Number(years[0]);
  try {
    if (years.length > 1 || (years.length === 1 && !/^\d{4}$/.test(years[0]))) {
      throw new Error("Invalid year");
    }
    validateGoalIdentifier(year, title);
  } catch (err) {
    return Response.json({ error: (err as Error).message }, { status: 400 });
  }

  let status: "active" | "archived" = "active";
  let category: string | undefined;
  if (request.method === "PATCH") {
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return Response.json({ error: "Invalid JSON" }, { status: 400 });
    }
    if (typeof body !== "object" || body === null || Array.isArray(body))
      return Response.json({ error: "Expected only status: active or archived, or category: string" }, { status: 400 });
    const keys = Object.keys(body);
    if (keys.length === 1 && "status" in body &&
        (body.status === "active" || body.status === "archived")) {
      status = body.status;
    } else if (keys.length === 1 && "category" in body && typeof body.category === "string") {
      category = body.category;
    } else {
      return Response.json({ error: "Expected only status: active or archived, or category: string" }, { status: 400 });
    }
  }

  const domain = requestDomain(request.url);
  if (domain instanceof Response) return domain;
  const root = vaultPath();
  let store = stores.get(root);
  if (!store) {
    store = new VaultStore(root);
    stores.set(root, store);
  }
  const pending = request.method === "PATCH"
    ? category !== undefined
      ? updateGoalCategory(store!, year, title, category, domain)
      : updateGoalStatus(store!, year, title, status, domain)
    : deleteGoal(store!, year, title, domain);
  let found: boolean;
  try { found = await pending; }
  catch (error) {
    return Response.json({ error: (error as Error).message, note: "Deletion may have disconnected plans; retry does not reconnect them." }, { status: "status" in (error as object) ? (error as { status: number }).status : 409 });
  }
  if (!found) return Response.json({ error: "目标不存在" }, { status: 404 });
  return Response.json({ ok: true });
}

export async function PATCH(request: Request, context: { params: Promise<{ title: string }> }) {
  return mutateGoal(request, context);
}

export async function DELETE(request: Request, context: { params: Promise<{ title: string }> }) {
  return mutateGoal(request, context);
}

/**
 * GET /api/goals/:title?year=2026 — 目标详情:实时进度 + 时间对比 +
 * 按月达成网格(次数型)+ 贡献记录 + 关联计划条目。year 缺省今年。
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ title: string }> }
) {
  const { title } = await params;
  if (title.trim() === "") {
    return Response.json({ error: "title 不能为空" }, { status: 400 });
  }
  const yearParam = new URL(request.url).searchParams.get("year");
  const year =
    yearParam !== null && /^\d{4}$/.test(yearParam)
      ? Number(yearParam)
      : dayjs().year();

  const domain = requestDomain(request.url);
  if (domain instanceof Response) return domain;
  const store = new VaultStore(vaultPath());
  const match = (await listGoals(store, domain)).goals.find(goal => goal.year === year && goal.title === title);
  const raw = match ? await store.readTextIfExists(match.rel) : null;
  if (raw === null) {
    return Response.json({ error: "目标不存在" }, { status: 404 });
  }
  const goal = parseGoal(match!.rel, raw);
  const detail = await goalDetail(
    store,
    dbPath(),
    goal,
    dayjs().format("YYYY-MM-DD"),
    domain
  );
  return Response.json({ ...detail, etag: createHash("sha256").update(raw).digest("hex") });
}
