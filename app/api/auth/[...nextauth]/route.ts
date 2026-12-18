import { handlers } from "@/auth";
import { withSessionCookieDomain } from "@/lib/auth/session-cookie-domain";
import { NextRequest } from "next/server";

/**
 * Auth.js 的 redirect 基址取自 req.url,而 Next standalone/dev 把 route handler
 * 的 req.url 建成监听地址(0.0.0.0:3000 / localhost:3000),不看 Host 头——
 * 反代后登录成功/失败的跳转会落到 0.0.0.0:3000(selfhost 2026-10-08 实测)。
 * 这里按转发头把 req.url 改回客户端实际使用的公共地址,两个入口
 * (IP:8443 / CF 域名)各自闭环,登录后不再跨入口跳转(cookie 是 host-only)。
 */
function withPublicUrl(req: NextRequest): NextRequest {
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  if (!host) return req;
  const current = new URL(req.url);
  if (current.host === host) return req;
  const proto =
    req.headers.get("x-forwarded-proto") ?? current.protocol.replace(/:$/, "");
  // Auth.js reads nextUrl when AUTH_URL is configured; preserve NextRequest.
  return new NextRequest(`${proto}://${host}${current.pathname}${current.search}`, {
    method: req.method,
    headers: req.headers,
    body: req.method === "GET" || req.method === "HEAD" ? undefined : req.body,
    duplex: "half",
  });
}

/**
 * 域名入口的会话 cookie 加父域 Domain(AUTH_COOKIE_DOMAIN,如 .example.com):
 * dsh 认证代理在另一个子域(dsh.<域名>),host-only cookie 到不了那里,
 * 助手 iframe 会被代理 fail-closed 成 401「unauthorized」(2026-10-09)。
 * 仅当公共 host 落在配置域内才加;IP/localhost 直连原样(域不匹配会被拒收)。
 */
function withCookieDomain(req: Request, res: Response): Response {
  const setCookies = res.headers.getSetCookie();
  if (setCookies.length === 0) return res;
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? "";
  const rewritten = withSessionCookieDomain(
    setCookies,
    host,
    process.env.AUTH_COOKIE_DOMAIN,
  );
  if (rewritten.every((value, i) => value === setCookies[i])) return res;
  const headers = new Headers(res.headers);
  headers.delete("set-cookie");
  for (const value of rewritten) headers.append("set-cookie", value);
  return new Response(res.body, {
    status: res.status,
    statusText: res.statusText,
    headers,
  });
}

async function handle(req: NextRequest, handler: (r: NextRequest) => Promise<Response> | Response) {
  return withCookieDomain(req, await handler(withPublicUrl(req)));
}

export const GET = (req: NextRequest) => handle(req, handlers.GET);
export const POST = (req: NextRequest) => handle(req, handlers.POST);
