import dayjs from "dayjs";
import { VaultStore } from "@/lib/vault/store";
import { appDbPath, vaultPath } from "@/lib/env";
import { extractDateIfChanged } from "@/lib/achievements/extract";

import { structuredResponse, wantsStructuredStream } from "@/lib/agent/structured-response";
import type { StructuredOptions } from "@/lib/agent/structured-consumer";

type ScanProgress = { date: string; completed: number; total: number; status: "running" | "processed" | "skipped" | "failed"; added?: number };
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
  async function scan(options: StructuredOptions = {}, report: (p: ScanProgress) => void = () => {}) {
    let scanned = 0, added = 0, failed = 0;
    const today = dayjs();
    for (let i = 0; i < days; i++) {
      options.signal?.throwIfAborted();
      const date = today.subtract(i, "day").format("YYYY-MM-DD");
      report({ date, completed: i, total: days, status: "running" });
      try {
        const outcome = await extractDateIfChanged(store, appDb, date, undefined, options);
        if (outcome.kind === "extracted") {
          scanned++;
          added += outcome.added;
          report({ date, completed: i + 1, total: days, status: "processed", added: outcome.added });
        } else {
          report({ date, completed: i + 1, total: days, status: "skipped" });
        }
      } catch {
        options.signal?.throwIfAborted();
        failed++;
        report({ date, completed: i + 1, total: days, status: "failed" });
      }
    }
    return { scanned, added, failed };
  }
  if (wantsStructuredStream(request)) {
    return structuredResponse<Awaited<ReturnType<typeof scan>>, ScanProgress>(request,
      (options, emit) => scan(options, progress => emit({ type: "progress", progress })), "扫描中断，请重试");
  }
  return Response.json(await scan());
}
