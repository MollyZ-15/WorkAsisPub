import dayjs from "dayjs";
import { VaultStore } from "@/lib/vault/store";
import { isValidDate } from "@/lib/habits/view";
import {
  createAchievement,
  deleteAchievement,
  nextAchievementColor,
  updateAchievement,
} from "@/lib/achievements/achievements";
import type { ImageInput } from "@/lib/achievements/image";
import { isWallTypeFilter, wallView, wallViewDetailed } from "@/lib/achievements/view";
import { DEFAULT_DOMAIN, isDomain, parseDomainFilter } from "@/lib/mode";

import { fingerprintFor } from "@/lib/achievements/extract";
import { recordSeenFingerprint } from "@/lib/achievements/pending";

import { dbPath, vaultPath, appDbPath } from "@/lib/env";

function badRequest(message: string): Response {
  return Response.json({ error: message }, { status: 400 });
}

/**
 * GET /api/achievements?from=&to=&type=&scope= — 成就墙：落盘成就 + 派生统计卡。
 * from/to 为 YYYY-MM-DD 闭区间（缺省不限）；type 为
 * manual/goal/ai/streak/count（缺省全部）。
 * `scope=home` 只保留有代表性的派生卡（连续/累计到达 10 的倍数或整月整年）。
 */
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const from = params.get("from");
  const to = params.get("to");
  const type = params.get("type");
  const scope = params.get("scope");
  const latest = params.get("latest");
  if (
    latest !== null &&
    (params.getAll("latest").length !== 1 ||
      !/^[1-9]\d?$/.test(latest) ||
      Number(latest) > 50)
  ) {
    return badRequest("latest must be an integer from 1 to 50");
  }
  if (from !== null && !isValidDate(from)) {
    return badRequest("from 格式须为 YYYY-MM-DD");
  }
  if (to !== null && !isValidDate(to)) {
    return badRequest("to 格式须为 YYYY-MM-DD");
  }
  if (type !== null && !isWallTypeFilter(type)) {
    return badRequest("type 须为 manual/goal/ai/streak/count");
  }
  if (scope !== null && scope !== "home") {
    return badRequest("scope 须为 home");
  }
  const domain = parseDomainFilter(params.get("domain"));
  if (domain === null) {
    return badRequest("domain 须为 life/work/all");
  }

  const store = new VaultStore(vaultPath());
  if (params.get("preview") === "true") {
    return Response.json(
      { nextColor: await nextAchievementColor(store) },
      {
        headers: { "Cache-Control": "no-store" },
      },
    );
  }
  const today = dayjs().format("YYYY-MM-DD");
  const { items, hiddenByDomain } = await wallViewDetailed(store, dbPath(), today, {
    ...(from !== null ? { from } : {}),
    ...(to !== null ? { to } : {}),
    ...(type !== null ? { type } : {}),
    ...(scope === "home" ? { scope: "home" as const } : {}),
    domain,
  });
  return Response.json({
    items: latest !== null ? items.slice(0, Number(latest)) : items,
    // 界面用它说明「另有 N 条没显示」；`latest` 截断的是显示，不是这个计数。
    hiddenByDomain,
  });
}

/**
 * POST /api/achievements — 手动添加成就（落 Personal/Achievements/ 单文件）。
 * body: { title, date?, note?, goal?, habit?, domain? }；date 缺省为今天，
 * domain 缺省 life。归属由提交它的入口给出，服务端不按内容推断。
 * 返回最新成就墙（不带筛选），客户端直接覆盖缓存。
 */
export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return badRequest("请求体须为 JSON");
  }
  if (typeof body !== "object" || body === null) {
    return badRequest("请求体须为 JSON 对象");
  }
  const { title, date, note, goal, habit, image, domain } = body as Record<
    string,
    unknown
  >;
  if (typeof title !== "string" || title.trim() === "") {
    return badRequest("title 不能为空");
  }
  if (domain !== undefined && !isDomain(domain)) {
    return badRequest("domain 须为 life/work");
  }
  const dateStr = date === undefined ? dayjs().format("YYYY-MM-DD") : date;
  if (typeof dateStr !== "string" || !isValidDate(dateStr)) {
    return badRequest("date 格式须为 YYYY-MM-DD");
  }
  for (const [key, v] of Object.entries({ note, goal, habit })) {
    if (v !== undefined && typeof v !== "string") {
      return badRequest(`${key} 须为字符串`);
    }
  }

  const store = new VaultStore(vaultPath());
  try {
    await createAchievement(store, {
      image: image as ImageInput | undefined,
      title: title.trim(),
      date: dateStr,
      ...(isDomain(domain) ? { domain } : {}),
      ...(typeof note === "string" ? { note } : {}),
      ...(typeof goal === "string" ? { goal: goal.trim() } : {}),
      ...(typeof habit === "string" ? { habit } : {}),
    });
  } catch (error) {
    return badRequest(error instanceof Error ? error.message : "保存失败");
  }
  // 手动上墙的标题登记为「不再提议」,避免 AI 提取再发一次同标题候选。
  recordSeenFingerprint(appDbPath(), fingerprintFor("ai", title.trim()));
  const today = dayjs().format("YYYY-MM-DD");
  return Response.json({
    items: await wallView(store, dbPath(), today, { domain: DEFAULT_DOMAIN }),
  });
}

export async function DELETE(request: Request) {
  try {
    const { rel, ...rest } = await request.json();
    if (typeof rel !== "string" || Object.keys(rest).length)
      return badRequest("仅支持按 rel 删除成就");
    await deleteAchievement(new VaultStore(vaultPath()), rel);
    return Response.json({ ok: true });
  } catch (error) {
    return badRequest(error instanceof Error ? error.message : "删除失败");
  }
}

export async function PATCH(request: Request) {
  try {
    const { rel, title, note, color, ...rest } = await request.json();
    if (
      typeof rel !== "string" ||
      typeof title !== "string" ||
      !title.trim() ||
      typeof note !== "string" ||
      Object.keys(rest).length
    )
      return badRequest("仅支持修改成就标题、小记和文字图颜色");
    const achievement = await updateAchievement(
      new VaultStore(vaultPath()),
      rel,
      title,
      note,
      color,
    );
    return Response.json({ achievement });
  } catch (error) {
    return badRequest(error instanceof Error ? error.message : "保存失败");
  }
}
