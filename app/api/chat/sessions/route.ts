import { appDbPath } from "@/lib/env";
import { listSessions } from "@/lib/agent/store";
import { parseDomainFilter } from "@/lib/mode";

/**
 * GET /api/chat/sessions?domain= — 会话列表（最近活跃在前）。
 *
 * 按归属过滤：生活模式的列表里不出现工作会话，反之亦然（spec
 * work-mode/domain-isolation「按模式过滤查询」）。缺省 life——没显式表态的
 * 调用方都来自生活侧，缺省漏出工作会话才是事故。
 *
 * `domain=all` 是给「全貌」类界面留的口子，与成就墙的「全部显示」同一语义。
 */
export async function GET(request: Request) {
  const domain = parseDomainFilter(new URL(request.url).searchParams.get("domain"));
  if (domain === null) {
    return Response.json({ error: "domain 须为 life/work/all" }, { status: 400 });
  }
  return Response.json({ domain, sessions: listSessions(appDbPath(), domain) });
}
