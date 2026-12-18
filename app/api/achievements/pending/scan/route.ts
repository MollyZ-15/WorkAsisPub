import dayjs from "dayjs";
import { VaultStore } from "@/lib/vault/store";
import { appDbPath, vaultPath } from "@/lib/env";
import { extractDateIfChanged } from "@/lib/achievements/extract";

const DEFAULT_SCAN_DAYS = 30;
const MAX_SCAN_DAYS = 90;

/**
 * POST /api/achievements/pending/scan — 一键补扫:从今天往前逐日检查,
 * 有小记且内容自上次提取以来有变化的日子重新提取(逐日复用
 * extractDateIfChanged 的 hash 判定,没变化的日子不调 AI)。
 * body: { days?: number } 缺省 30,上限 90。单日失败不中断,计入 failed。
 */
export async function POST(request: Request) {
  let days = DEFAULT_SCAN_DAYS;
  try {
    const body = (await request.json()) as Record<string, unknown>;
    if (body.days !== undefined) {
      if (typeof body.days !== "number" || !Number.isInteger(body.days) || body.days < 1) {
        return Response.json({ error: "days 须为正整数" }, { status: 400 });
      }
      days = Math.min(body.days, MAX_SCAN_DAYS);
    }
  } catch {
    // 无 body 或非 JSON:用默认值
  }
  const store = new VaultStore(vaultPath());
  const appDb = appDbPath();
  let scanned = 0;
  let added = 0;
  let failed = 0;
  const today = dayjs();
  for (let i = 0; i < days; i++) {
    const date = today.subtract(i, "day").format("YYYY-MM-DD");
    try {
      const outcome = await extractDateIfChanged(store, appDb, date);
      if (outcome.kind === "extracted") {
        scanned++;
        added += outcome.added;
      }
    } catch {
      failed++;
    }
  }
  return Response.json({ scanned, added, failed });
}
