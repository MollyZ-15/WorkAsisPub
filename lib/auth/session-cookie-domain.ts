/**
 * 会话 cookie 的动态 Domain(selfhost 双入口修复,2026-10-09)。
 *
 * 域名入口下 dsh 认证代理在另一个子域(dsh.<域名>),而 Auth.js 签发的
 * 会话 cookie 是 host-only——浏览器不会把它发给子域,代理 fail-closed
 * 一律 401「unauthorized」。这里按「本次请求的公共 host」决定要不要给
 * 会话 cookie 追加父域 Domain:
 *   - host 落在 AUTH_COOKIE_DOMAIN 内(子域或裸域)→ 加 Domain,子域可达;
 *   - IP/localhost/域外 host → 原样(域不匹配的 Domain 浏览器直接拒收,
 *     IP 直连入口会因此登不上)。
 * 只动会话 cookie:__Host- 前缀(csrf)按规范禁止 Domain 属性。
 */

export const SESSION_COOKIE_NAMES = new Set([
  "authjs.session-token",
  "__Secure-authjs.session-token",
]);

function cookieName(setCookie: string): string {
  const at = setCookie.indexOf("=");
  return at === -1 ? "" : setCookie.slice(0, at).trim();
}

/** host 头可能带端口;匹配域边界:恰为裸域,或以 `.xxx` 结尾的真子域。 */
function hostWithinDomain(host: string, domain: string): boolean {
  const hostname = host.replace(/:\d+$/, "").toLowerCase();
  const bare = domain.replace(/^\./, "").toLowerCase();
  return hostname === bare || hostname.endsWith(`.${bare}`);
}

/**
 * 服务端 signIn(server action)路径用:jar 中存在的会话 cookie 里,
 * 哪些需要以指定 Domain 重发一份。门控规则与 withSessionCookieDomain 一致。
 * domain 为空(undefined/"")时返回空数组。
 */
export function sessionCookiesForDomain(
  presentCookieNames: Iterable<string>,
  host: string,
  domain?: string,
): { name: string; domain: string }[] {
  if (domain === undefined || domain === "" || !hostWithinDomain(host, domain)) {
    return [];
  }
  const normalized = domain.startsWith(".") ? domain : `.${domain}`;
  const out: { name: string; domain: string }[] = [];
  for (const name of presentCookieNames) {
    if (SESSION_COOKIE_NAMES.has(name)) out.push({ name, domain: normalized });
  }
  return out;
}

/** 过期会话 cookie 的属性(与会话 cookie 的 httpOnly/secure/sameSite 一致)。 */
const EXPIRE_ATTRS = "Path=/; Max-Age=0; Secure; HttpOnly; SameSite=lax";

/**
 * 登出用:清空会话 cookie 的完整 Set-Cookie 值列表。
 * 每个已知会话名两份——host-only 一份(next-auth 登录时写的),Domain 一份
 * (域名入口补发的);两份是不同 cookie,只清一份等于没退。未登录/域外 host
 * 时多发的过期 cookie 无害。
 * 必须逐条 append 到响应头,不能走 cookies().set():jar 按 cookie 名去重,
 * 同名的两份只会剩最后一份(2026-10-09 生产实测:host-only 那份就是这样
 * 活下来的,/login 又把用户弹回首页)。
 */
export function expiredSessionCookieHeaders(
  host: string,
  domain?: string,
): string[] {
  const names = [...SESSION_COOKIE_NAMES];
  return [
    ...names.map((name) => `${name}=; ${EXPIRE_ATTRS}`),
    ...sessionCookiesForDomain(names, host, domain).map(
      ({ name, domain: cookieDomain }) => `${name}=; ${EXPIRE_ATTRS}; Domain=${cookieDomain}`,
    ),
  ];
}

/**
 * 重写一组 Set-Cookie 值:命中的会话 cookie 统一带(或替换为)指定 Domain,
 * 其余原样返回。domain 为空(undefined/"")时不做任何事。
 */
export function withSessionCookieDomain(
  setCookies: string[],
  host: string,
  domain?: string,
): string[] {
  if (domain === undefined || domain === "" || !hostWithinDomain(host, domain)) {
    return setCookies;
  }
  const normalized = domain.startsWith(".") ? domain : `.${domain}`;
  return setCookies.map((value) => {
    if (!SESSION_COOKIE_NAMES.has(cookieName(value))) return value;
    const stripped = value.replace(/;\s*Domain=[^;]*/i, "");
    return `${stripped}; Domain=${normalized}`;
  });
}
