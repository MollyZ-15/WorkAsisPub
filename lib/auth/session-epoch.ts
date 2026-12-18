import type { JWT } from "next-auth/jwt";
import { bumpEpoch, readEpoch } from "../settings/app-settings";

/**
 * 会话失效纪元(selfhost 登出修复,2026-10-09)。
 *
 * 只删 cookie 的登出挡不住 proxy.ts 的中间件:NextAuth 对每个受保护请求都会
 * 重签会话 JWT 并重发 cookie(@auth/core/lib/actions/session.js 里 jwt.encode +
 * sessionCookies 那段,即滑动续期)。设置页的后台请求(library/habits/quantities)
 * 会抢在登出前后把刚删掉的会话种回来——生产实测:点完「退出登录」界面停在
 * /login,再访问 / 却直接进得去,会话根本没断;同理,只要同学偶尔用一下这个站,
 * 他们的会话就永远不过期。
 *
 * 这里给会话一个服务端可失效的锚:登录时把当前纪元写进 JWT,之后每次校验都拿
 * 它与存库值比对,对不上就判定会话无效(jwt 回调返回 null)。@auth/core 收到
 * null 会连带清掉会话 cookie,中间件再重发也复活不了。登出 +1,于是
 * 「退出登录」= 退出所有设备(单账号共享密码的场景,这正是想要的语义)。
 *
 * 旧 token 没有这个声明,上线即全部失效——存量会话(含其他同学手里的)一次性清空。
 */

const EPOCH_KEY = "auth.session.epoch";
const EPOCH_LABEL = "Invalid session epoch";

export function getSessionEpoch(dbPath: string): number {
  return readEpoch(dbPath, EPOCH_KEY, EPOCH_LABEL);
}

export function bumpSessionEpoch(dbPath: string): number {
  return bumpEpoch(dbPath, EPOCH_KEY, EPOCH_LABEL);
}

/**
 * 登录路径给 token 打上当前纪元;刷新路径只做比对——这里绝不能顺手补写纪元,
 * 否则中间件每次刷新都等于重新授权,登出就又白做了。
 * 返回 null 表示会话已失效,@auth/core 会清 cookie 并当作未登录。
 */
export function sessionEpochJwt(dbPath: string, token: JWT, signingIn: boolean): JWT | null {
  if (signingIn) return { ...token, sessionEpoch: getSessionEpoch(dbPath) };
  return token.sessionEpoch === getSessionEpoch(dbPath) ? token : null;
}
