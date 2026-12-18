import { appDbPath } from "@/lib/env";
import { listPending } from "@/lib/achievements/pending";
import { parseDomainFilter } from "@/lib/mode";

/**
 * GET /api/achievements/pending?domain= — 待确认队列(spec §4.4 置顶待确认区)。
 * 纯读取:提取由小记写入即时触发(见 lib/achievements/trigger.ts),
 * 历史回填走 POST /api/achievements/pending/scan。
 *
 * domain 缺省 life:待确认区是操作队列,别的域的东西不该摆到用户面前。
 */
export async function GET(request: Request) {
  const domain = parseDomainFilter(
    new URL(request.url).searchParams.get("domain"),
  );
  if (domain === null) {
    return Response.json({ error: "domain 须为 life/work/all" }, { status: 400 });
  }
  return Response.json({ items: listPending(appDbPath(), domain) });
}
