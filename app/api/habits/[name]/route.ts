import dayjs from "dayjs";
import { VaultStore } from "@/lib/vault/store";
import { retractFact } from "@/lib/vault/intake";
import { factErrorResponse } from "@/lib/vault/records";
import { habitsView, isValidDate } from "@/lib/habits/view";
import { habitDetailView, isStatsRange, statsAnchorForRange } from "@/lib/habits/detail";

import { dbPath, vaultPath } from "@/lib/env";

/**
 * GET /api/habits/:name?range=month|quarter|year — 习惯详情：
 * 定义 + 三档统计 + 热力图历史 + 强度分曲线 + 频次型周期视图。
 * 归档习惯也可查看；定义不存在返回 404。
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ name: string }> }
) {
  const { name } = await params;
  if (name.trim() === "") {
    return Response.json({ error: "name 不能为空" }, { status: 400 });
  }
  const rangeParam = new URL(request.url).searchParams.get("range") ?? "month";
  if (!isStatsRange(rangeParam)) {
    return Response.json(
      { error: "range 须为 month / quarter / year" },
      { status: 400 }
    );
  }

  const store = new VaultStore(vaultPath());
  const today = dayjs().format("YYYY-MM-DD");
  // 可选统计锚点（日历浏览月份 YYYY-MM）：锚到该月所在 range 周期的结束日，未结束锚今天
  const anchorParam = new URL(request.url).searchParams.get("anchor");
  let statsAnchor: string | undefined;
  if (anchorParam !== null) {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(anchorParam)) {
      return Response.json({ error: "anchor 须为 YYYY-MM" }, { status: 400 });
    }
    statsAnchor = statsAnchorForRange(rangeParam, anchorParam, today);
  }
  try {
  const detail = await habitDetailView(store, dbPath(), name, rangeParam, today, statsAnchor);
  if (detail === null) {
    return Response.json({ error: "习惯不存在" }, { status: 404 });
  }
  return Response.json(detail);
  } catch (error) { return factErrorResponse(error); }
}

/** DELETE /api/habits/:name?date=YYYY-MM-DD — 取消当日打卡。 */
export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ name: string }> }
) {
  const { name } = await params;
  if (name.trim() === "") {
    return Response.json({ error: "name 不能为空" }, { status: 400 });
  }
  const date = new URL(request.url).searchParams.get("date");
  if (date === null || !isValidDate(date)) {
    return Response.json(
      { error: "date 格式须为 YYYY-MM-DD" },
      { status: 400 }
    );
  }

  const query = new URL(request.url).searchParams;
  const expected = query.get("expectedValue");
  if (expected !== null && expected !== "true" && expected !== "false") return Response.json({ error: "Invalid expectedValue" }, { status: 400 });
  try {
    const store = new VaultStore(vaultPath());
    const result = await retractFact(store, dbPath(), { kind: "habit", id: name, date,
      operationId: query.get("operationId") ?? undefined,
      expected: expected === null ? undefined : expected === "true" });
    return Response.json({ ...result, habits: await habitsView(store, dbPath(), date) });
  } catch (error) { return factErrorResponse(error); }
}
