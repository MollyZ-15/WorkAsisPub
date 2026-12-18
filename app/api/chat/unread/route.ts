import dayjs from "dayjs";
import { VaultStore } from "@/lib/vault/store";
import { appDbPath, dbPath, vaultPath } from "@/lib/env";
import { markSessionRead, unreadCount } from "@/lib/agent/store";
import { maybeDailyOpener } from "@/lib/agent/opener";
import { parseDomainFilter } from "@/lib/mode";

/**
 * GET /api/chat/unread?domain= — 未读 assistant 消息数（聊天入口红点）。
 * ChatFab 每 15s 轮询这里,顺带做应用内提醒的懒 cron:到点
 * (REMINDER_OPENER_TIME,默认 19:00)生成当天 AI 开场白存为未读。
 *
 * 未读数按当前模式算:工作模式的红点不为生活会话亮,反之亦然。
 * 开场白是生活侧的东西(读打卡与小记),只在生活模式下生成——
 * 不至于因为用户当晚一直在工作区,就让 AI 拿生活数据去说话。
 */
export async function GET(request: Request) {
  const domain = parseDomainFilter(new URL(request.url).searchParams.get("domain"));
  if (domain === null) {
    return Response.json({ error: "domain 须为 life/work/all" }, { status: 400 });
  }
  const appDb = appDbPath();
  if (domain !== "work") {
    try {
      await maybeDailyOpener(new VaultStore(vaultPath()), dbPath(), appDb, dayjs().format("YYYY-MM-DD"));
    } catch {
      // 开场白生成失败(vault 未配置/AI 故障等)不影响未读数查询
    }
  }
  return Response.json({ unread: unreadCount(appDb, domain) });
}

/** POST /api/chat/unread — body: { sessionId, domain? }，标记该会话已读。 */
export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "请求体须为 JSON" }, { status: 400 });
  }
  const { sessionId, domain: rawDomain } = (body ?? {}) as Record<string, unknown>;
  if (typeof sessionId !== "string" || !/^[\w-]{1,64}$/.test(sessionId)) {
    return Response.json({ error: "sessionId 非法" }, { status: 400 });
  }
  const domain = parseDomainFilter(rawDomain);
  if (domain === null) {
    return Response.json({ error: "domain 须为 life/work/all" }, { status: 400 });
  }
  const appDb = appDbPath();
  markSessionRead(appDb, sessionId);
  return Response.json({ unread: unreadCount(appDb, domain) });
}
