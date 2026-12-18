import { auth } from "@/auth";
import { headers } from "next/headers";
import { NextResponse } from "next/server";
import { appDbPath } from "@/lib/env";
import { bumpAiEpoch } from "@/lib/settings/ai";
import { bumpSessionEpoch } from "@/lib/auth/session-epoch";
import { expiredSessionCookieHeaders } from "@/lib/auth/session-cookie-domain";

/**
 * POST /api/auth/logout — 退出登录。
 * 持有效会话时先撤销 AI 纪元(掐断全部已建立的 dsh 连接,兑现
 * /api/settings/ai/revoke 注释里「退出登录时应同时调用」的约定;未登录调用
 * 则跳过,避免匿名请求随意掐断他人的 AI 连接)。
 * 会话 cookie 的失效由这里自己下发:host-only 与 Domain 两个变体各发一份
 * 过期 cookie,逐条 append 进响应头(见 expiredSessionCookieHeaders)。
 * 不用 next-auth 的 signOut:它在 route handler 里按请求头推断 secure,
 * 只清裸名那份,__Secure- 前缀的会话 cookie 原地存活(2026-10-09 生产实测)。
 * 清除 cookie 跟在 200 响应里下发、不走路由跳转——会剥 3xx Set-Cookie 的
 * 网络(企业网关)也能退干净。客户端收到后自行跳 /login。
 */
export async function POST() {
  // 未登录调用只清自己的 cookie,不做任何全站副作用——否则匿名请求 POST 一下
  // 就能把所有人踢下线 / 掐断所有 AI 连接。
  if ((await auth()) !== null) {
    try {
      // 会话失效才是登出的实质:纪元 +1 后,存量 JWT 与中间件稍后重发的 cookie
      // 都判为无效(见 lib/auth/session-epoch.ts)。独立于下面 AI 的撤销,
      // 免得 AI 侧失败把会话失效一起带走。
      bumpSessionEpoch(appDbPath());
    } catch {
      // 数据库不可写时不阻断:至少把 cookie 清掉
    }
    try {
      bumpAiEpoch(appDbPath());
    } catch {
      // 撤销失败(如数据库不可写)不阻断退出
    }
  }
  const requestHeaders = await headers();
  const host =
    requestHeaders.get("x-forwarded-host") ?? requestHeaders.get("host") ?? "";
  const res = NextResponse.json({ ok: true });
  for (const value of expiredSessionCookieHeaders(host, process.env.AUTH_COOKIE_DOMAIN)) {
    res.headers.append("set-cookie", value);
  }
  return res;
}
