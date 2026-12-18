import NextAuth, { type Session } from "next-auth";
import Credentials from "next-auth/providers/credentials";
import bcrypt from "bcryptjs";
import { cookies, headers } from "next/headers";
import { appDbPath } from "./lib/env";
import { aiSessionJwt } from "./lib/settings/ai";
import { sessionEpochJwt } from "./lib/auth/session-epoch";
import {
  SESSION_COOKIE_NAMES,
  sessionCookiesForDomain,
} from "./lib/auth/session-cookie-domain";

const nextAuth = NextAuth({
  providers: [
    Credentials({
      credentials: {
        password: { label: "Password", type: "password" },
      },
      authorize: async (credentials) => {
        const password =
          typeof credentials?.password === "string" ? credentials.password : null;
        const hash = process.env.AUTH_PASSWORD_HASH;
        if (!password || !hash) return null;
        const ok = await bcrypt.compare(password, hash);
        if (!ok) return null;
        return { id: "owner", name: "Owner" };
      },
    }),
  ],
  session: { strategy: "jwt" },
  callbacks: {
    /**
     * 登录时打上 AI 纪元与会话纪元;刷新时会话纪元对不上就返回 null
     * (会话失效,见 lib/auth/session-epoch.ts)。返回 null 会让 @auth/core
     * 把会话当未登录并清掉 cookie,中间件的滑动续期因此无法复活已登出的会话。
     */
    jwt: ({ token, user }) => {
      const signingIn = user !== undefined;
      const dbPath = appDbPath();
      return sessionEpochJwt(dbPath, aiSessionJwt(dbPath, token, signingIn), signingIn);
    },
  },
  pages: { signIn: "/login" },
  trustHost: true,
});

/**
 * 免登录模式:未配置 AUTH_PASSWORD_HASH 即开放访问(自建自用场景),
 * 所有请求视为 owner。auth() 两种调用形态(取会话 / 包装中间件)都兜住,
 * 各路由与 proxy.ts 无需感知差异。dsh 认证代理的放行见 server/dsh-auth-proxy.mjs。
 * 判定本身在 lib/auth/auth-disabled.ts(设置页等处只需布尔值,不应拖入 next-auth)。
 */
import { authDisabled } from "./lib/auth/auth-disabled";
export { authDisabled };

// 免登录模式没有真实会话需要签名;AUTH_SECRET 缺省时用进程级随机值兜底,
// 避免 /api/auth/* 被访问时 NextAuth 抛 MissingSecret。重启即换新,无副作用。
if (authDisabled && !process.env.AUTH_SECRET) {
  const { randomBytes } = await import("node:crypto");
  process.env.AUTH_SECRET = randomBytes(32).toString("base64");
}

type NextAuthAuth = typeof nextAuth.auth;

function ownerSession(): Session {
  return {
    user: { id: "owner", name: "Owner" },
    expires: new Date(Date.now() + 30 * 24 * 3600 * 1000).toISOString(),
  };
}

export const auth: NextAuthAuth = (
  authDisabled
    ? (...args: unknown[]) => {
        if (typeof args[0] === "function") {
          const fn = args[0] as (req: { auth: Session }, ctx: unknown) => unknown;
          // 直接挂到原请求对象上:{...req} 展开会丢 NextRequest 的 nextUrl(非自有可枚举属性)
          return (req: object, ctx: unknown) => {
            (req as { auth?: Session }).auth = ownerSession();
            return fn(req as { auth: Session }, ctx);
          };
        }
        return Promise.resolve(ownerSession());
      }
    : nextAuth.auth
) as NextAuthAuth;

export const { handlers } = nextAuth;

/**
 * signIn 包一层:server action 登录时,next-auth 在进程内调 Auth() 并
 * 直接把 Set-Cookie 写进 cookie jar(见 next-auth/src/lib/actions.ts),
 * 不经过 [...nextauth] 路由的 Domain 后处理——域名入口登录的 cookie
 * 仍是 host-only,dsh.<域名> 认证代理收不到,助手 401(2026-10-09 二诊)。
 * 这里在登录后以相同值补发一份带 Domain 的会话 cookie;两条 Set-Cookie
 * 并存时值相同,无害。IP/未配置域名时 sessionCookiesForDomain 为空,零影响。
 */
async function reissueSessionCookiesOnDomain(): Promise<void> {
  const domain = process.env.AUTH_COOKIE_DOMAIN;
  if (!domain) return;
  const requestHeaders = await headers();
  const host =
    requestHeaders.get("x-forwarded-host") ?? requestHeaders.get("host") ?? "";
  const jar = await cookies();
  const plan = sessionCookiesForDomain(
    [...SESSION_COOKIE_NAMES].filter((name) => jar.get(name) !== undefined),
    host,
    domain,
  );
  for (const { name, domain: cookieDomain } of plan) {
    jar.set(name, jar.get(name)?.value ?? "", {
      httpOnly: true,
      sameSite: "lax",
      secure: true,
      path: "/",
      domain: cookieDomain,
      maxAge: 30 * 24 * 3600, // 对齐 Auth.js session 默认 maxAge(30 天)
    });
  }
}

type NextAuthSignIn = typeof nextAuth.signIn;

export const signIn: NextAuthSignIn = (async (
  ...args: Parameters<NextAuthSignIn>
) => {
  try {
    const result = await nextAuth.signIn(...args);
    await reissueSessionCookiesOnDomain();
    return result;
  } catch (error) {
    // 成功路径抛的是 NEXT_REDIRECT(此时 cookie 已写入 jar);AuthError 时重发为空操作
    await reissueSessionCookiesOnDomain();
    throw error;
  }
}) as NextAuthSignIn;

/**
 * 登出不走 next-auth 的 signOut:它在 route handler 里按请求头推断 secure,
 * 只清裸名那份会话 cookie,`__Secure-` 前缀的原地存活(2026-10-09 生产实测
 * ——「退出登录」后 /login 把用户弹回首页)。清理由
 * /api/auth/logout 用 expiredSessionCookieHeaders 逐条下发。 */

