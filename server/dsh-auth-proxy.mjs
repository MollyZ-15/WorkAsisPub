/**
 * dsh 认证代理:跑在 dsh 容器内,监听 0.0.0.0,把浏览器流量转发给
 * 绑在 loopback 的 dsh web。所有 HTTP 与 WebSocket upgrade 先过
 * WorkAsis 的 NextAuth 会话校验(无状态 JWT,fail-closed),再转发。
 *
 * - Host/Origin/Referer 改写为上游 authority,过 dsh 的 Host/Origin 信任栅栏
 * - 浏览器尚无 dsh cookie 时,GET / 注入进程启动 token(303 换 dsh cookie),
 *   token 只存在本进程内存,永不下发给客户端
 * - 已建立的 WS 连接登记在册,供全局开关/撤销纪元掐断(见 closeAllSockets)
 */
import http from "node:http";
import net from "node:net";
import { createHash } from "node:crypto";
import { decode } from "next-auth/jwt";
import { isExecutionRequest } from "./dsh-policy.mjs";
import { prefixHtml, prefixHeaders, prefixScript } from "./dsh-prefix.mjs";
import { createHttpStreamBridge } from "./dsh-http-stream.mjs";

/** @typedef {import("node:http").Server & { closeAllSockets: () => void }} AuthProxyServer */

export function parseCookieHeader(headerValue) {
  const out = {};
  if (typeof headerValue !== "string") return out;
  for (const segment of headerValue.split(";")) {
    const at = segment.indexOf("=");
    if (at === -1) continue;
    out[segment.slice(0, at).trim()] = segment.slice(at + 1).trim();
  }
  return out;
}

const SESSION_COOKIE_NAMES = ["authjs.session-token", "__Secure-authjs.session-token"];
const DSH_COOKIE_MARKER = "dsh-auth-";
const OPERATOR_SCRIPT_PATH = "/workasis-operator.js";
function sameOrigin(req) {
  try {
    const origin = new URL(req.headers.origin);
    return ["http:", "https:"].includes(origin.protocol) && origin.host === req.headers.host;
  } catch { return false; }
}
// The proxy, not the browser hostname, authorizes this single-operator deployment.
// Keep the native HTTP/WebSocket carriers; only declare ownership before dsh boots.
//
// It also carries the current mode: WorkAsis embeds this page per mode, and the
// session an opening creates must be created in that mode's domain. The value
// starts in the opening hash (it has to be right for the very first RPC) and is
// refreshed by postMessage when the user switches mode with the panel open.
// Wrapped both as the declared transport and on the global, because a native
// build that ignores __DSH_TRANSPORT__ would otherwise use an unwrapped fetch.
const OPERATOR_SCRIPT = `(() => {
  const MODES = ["life", "work"];
  const readMode = () => {
    if (MODES.includes(globalThis.__WORKASIS_MODE__)) return globalThis.__WORKASIS_MODE__;
    const hash = String(globalThis.location?.hash ?? "").replace(/^#/, "");
    return new URLSearchParams(hash).get("workasis-mode") === "work" ? "work" : "life";
  };
  const native = globalThis.fetch.bind(globalThis);
  // Tag the call in place rather than rebuilding it as a Request: the input object
  // is handed to the native fetch untouched, so a streaming body is never disturbed.
  const tagged = (input, init) => {
    const source = init?.headers ?? (typeof input === "object" && input !== null ? input.headers : undefined);
    const headers = new Headers(source);
    headers.set("x-workasis-mode", readMode());
    return native(input, { ...init, headers });
  };
  globalThis.fetch = tagged;
  globalThis.__DSH_TRANSPORT__ = { ...globalThis.__DSH_TRANSPORT__, fetch: tagged, ownsHost: true };
  globalThis.addEventListener?.("message", (event) => {
    if (event.source !== globalThis.parent || event.origin !== globalThis.location?.origin) return;
    const data = event?.data;
    if (data?.type === "workasis-mode" && MODES.includes(data.mode)) globalThis.__WORKASIS_MODE__ = data.mode;
  });
})();`;

/** Requested domain, if the caller declared one. Absent/illegal means "not stated". */
export function requestedDomain(headers) {
  const value = headers?.["x-workasis-mode"];
  return value === "work" || value === "life" ? value : undefined;
}

export function sessionTokenFromCookies(cookies) {
  for (const name of SESSION_COOKIE_NAMES) {
    if (typeof cookies[name] === "string" && cookies[name] !== "") return { token: cookies[name], name };
  }
  return undefined;
}

export function createSessionVerifier({ secret, policyUrl, internalSecret, fetchImpl = fetch }) {
  return async (token, cookieName, onLogin) => {
    if (!secret || !internalSecret || !SESSION_COOKIE_NAMES.includes(cookieName)) return false;
    try {
      const payload = await decode({ token, secret, salt: cookieName });
      if (!payload || !Number.isSafeInteger(payload.aiEpoch) || payload.aiEpoch < 0) return false;
      // Do not authorize from the poller's cache: revoked JWTs must not reconnect.
      const response = await fetchImpl(policyUrl, {
        headers: { "x-dsh-internal": internalSecret }, signal: AbortSignal.timeout(5000), cache: "no-store",
      });
      if (!response.ok) return false;
      const policy = await response.json();
      if (!Number.isSafeInteger(policy.epoch) || policy.epoch < 0 || payload.aiEpoch !== policy.epoch) return false;
      const login = payload.dshLogin || payload.jti;
      if (typeof login === "string" && login) onLogin?.(login);
      return true;
    } catch { return false; }
  };
}

/**
 * @param {object} opts
 * @param {number} opts.upstreamPort dsh web 的 loopback 端口
 * @param {(token: string, cookieName: string, onLogin?: (id: string) => void) => Promise<boolean>} opts.verifySession 会话校验
 * @param {() => string | undefined} opts.getLaunchToken 当前 dsh 进程启动 token
 * @param {(headerValue: string | undefined) => boolean} [opts.verifyInternal]
 *        内部服务凭据校验(x-dsh-internal 头,服务端对服务端;缺省不接受)
 * @param {(request: {method?: string, url?: string}) => Promise<boolean>} [opts.allowWhileDisabled]
 *        全局开关关闭时的放行判断(缺省 = 开关视为开,全部放行;gate 2 注入)
 * @param {{ admit: (method: string, body: unknown, domain?: "life" | "work") => Promise<{abortBeforeForward: () => Promise<void>, complete: (reply: unknown) => Promise<void>}> }} [opts.vaultAdmission]
 *        第三个参数是浏览器声明的归属,缺省表示没表态(见 requestedDomain)
 * @param {boolean} [opts.authDisabled] 免登录部署(未配 AUTH_PASSWORD_HASH):跳过会话校验
 * @returns {AuthProxyServer}
 */
export function createAuthProxy({ upstreamPort, verifySession, getLaunchToken, verifyInternal, allowWhileDisabled, vaultAdmission, authDisabled, requireAuthenticatedHealth = false }) {
  const upstreamAuthority = `127.0.0.1:${upstreamPort}`;
  const liveSockets = new Set();
  let nativeCredential;
  const streams = createHttpStreamBridge({ upstreamAuthority, credential: async () => (await nativeCookie()).split(";")[0] });

  async function nativeCookie() {
    const token = getLaunchToken();
    if (!token) throw new Error("Native authentication not ready");
    if (nativeCredential?.token !== token) {
      const pending = fetch(`http://${upstreamAuthority}/?token=${encodeURIComponent(token)}`, {
        redirect: "manual", signal: AbortSignal.timeout(5000),
      }).then(async (response) => {
        await response.arrayBuffer();
        const cookies = response.headers.getSetCookie();
        const cookie = cookies.find((value) => value.startsWith(DSH_COOKIE_MARKER));
        if (response.status !== 303 || !cookie) throw new Error("Native authentication failed");
        return cookie;
      });
      nativeCredential = { token, pending };
      pending.catch(() => { if (nativeCredential?.pending === pending) nativeCredential = undefined; });
    }
    return nativeCredential.pending;
  }

  async function authorized(req, onLogin) {
    if (authDisabled === true) return true;
    if (verifyInternal !== undefined && verifyInternal(req.headers["x-dsh-internal"])) return true;
    const token = sessionTokenFromCookies(parseCookieHeader(req.headers.cookie));
    if (token === undefined) return false;
    try {
      return (await verifySession(token.token, token.name, onLogin)) === true;
    } catch {
      return false;
    }
  }

  function rewrittenHeaders(req) {
    const headers = { ...req.headers };
    headers.host = upstreamAuthority;
    if (typeof headers.origin === "string") headers.origin = `http://${upstreamAuthority}`;
    if (typeof headers.referer === "string") {
      headers.referer = headers.referer.replace(/^https?:\/\/[^/]+/, `http://${upstreamAuthority}`);
    }
    return headers;
  }

  function hasDshCookie(req) {
    return (req.headers.cookie ?? "").includes(DSH_COOKIE_MARKER);
  }

  function bootstrapPath(req) {
    if (req.method !== "GET") return req.url;
    if (req.url !== "/" && req.url !== "") return req.url;
    if (hasDshCookie(req)) return req.url;
    const token = getLaunchToken();
    if (token === undefined) return req.url;
    return `/?token=${encodeURIComponent(token)}`;
  }

  const server = http.createServer(async (req, res) => {
    const mounted = req.url === "/dsh" || req.url?.startsWith("/dsh/");
    if (mounted && req.url === "/dsh") { res.writeHead(308, { location: "/dsh/" }); res.end(); return; }
    if (mounted) req.url = req.url.slice(4);
    if (mounted && req.headers.origin && !sameOrigin(req)) { res.writeHead(403); res.end("Origin forbidden"); return; }
    // 活性探测:不验会话(本信息不敏感),但必须真摸到上游才算活——
    // 代理活着而上游死了,正是「假 ready → 白屏」的根因。
    if (req.method === "GET" && req.url === "/healthz") {
      if (requireAuthenticatedHealth) {
        try { await nativeCookie(); res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ upstream: true })); }
        catch { res.writeHead(503, { "content-type": "application/json" }).end(JSON.stringify({ upstream: false })); }
        return;
      }
      const probe = net.connect({ host: "127.0.0.1", port: upstreamPort });
      const answer = (ok) => {
        probe.destroy();
        res.writeHead(ok ? 200 : 503, { "content-type": "application/json" });
        res.end(JSON.stringify({ upstream: ok }));
      };
      probe.setTimeout(1500);
      probe.once("connect", () => answer(true));
      probe.once("timeout", () => answer(false));
      probe.once("error", () => answer(false));
      return;
    }
    const revision = connectionRevision;
    let login;
    if (!(await authorized(req, id => { login = id; }))) {
      res.writeHead(401, { "content-type": "text/plain; charset=utf-8" });
      res.end("unauthorized");
      return;
    }
    if (allowWhileDisabled !== undefined && !(await allowWhileDisabled(req))) {
      res.writeHead(403, { "content-type": "text/plain; charset=utf-8" });
      res.end("ai disabled");
      return;
    }
    if (mounted && new URL(req.url, "http://localhost").pathname === "/workasis-stream") {
      if (revision !== connectionRevision || res.destroyed) { res.writeHead(401).end("Admission changed"); return; }
      const scheme = req.headers["x-forwarded-proto"] ?? (req.socket.encrypted ? "https" : "http");
      if (["POST", "DELETE"].includes(req.method) && req.headers.origin !== `${scheme}://${req.headers.host}`) { res.writeHead(403).end("Origin forbidden"); return; }
      const token = sessionTokenFromCookies(parseCookieHeader(req.headers.cookie))?.token;
      const identity = login ? `login:${login}` : token ?? req.headers["x-dsh-internal"] ?? (authDisabled ? "disabled" : "");
      const owner = createHash("sha256").update(String(identity)).digest("hex");
      await streams.handle(req, res, owner);
      return;
    }
    if (req.method === "GET" && req.url === OPERATOR_SCRIPT_PATH) {
      res.writeHead(200, { "content-type": "text/javascript; charset=utf-8", "cache-control": "no-store" });
      res.end(OPERATOR_SCRIPT);
      return;
    }
    if (mounted && req.method === "GET" && req.url === "/workasis-prefix.js") {
      res.writeHead(200, { "content-type": "text/javascript; charset=utf-8", "cache-control": "no-store" });
      res.end(prefixScript);
      return;
    }
    let internalCookie;
    if (verifyInternal?.(req.headers["x-dsh-internal"])) {
      try { internalCookie = (await nativeCookie()).split(";")[0]; }
      catch { res.writeHead(503); res.end("Native authentication unavailable"); return; }
    }
    let buffered;
    let admission;
    if (vaultAdmission && isExecutionRequest(req)) {
      try {
        const chunks = [];
        let size = 0;
        for await (const chunk of req) {
          size += chunk.length;
          if (size > 2 * 1024 * 1024) throw new Error("Native request too large");
          chunks.push(chunk);
        }
        buffered = Buffer.concat(chunks);
        const method = new URL(req.url, "http://localhost").pathname.slice(5);
        const body = JSON.parse(buffered.toString());
        if (body.method !== method) throw new Error("RPC method mismatch");
        // The session this call creates belongs to the domain the opening declared.
        admission = await vaultAdmission.admit(method, body, requestedDomain(req.headers));
        buffered = Buffer.from(JSON.stringify(body));
      } catch (error) {
        res.writeHead(409, { "content-type": "text/plain; charset=utf-8" });
        res.end(error.message);
        return;
      }
    }
    const headers = rewrittenHeaders(req);
    const operatorPage = req.method === "GET" && /^\/(?:index\.html)?(?:\?|$)/.test(req.url ?? "");
    if (operatorPage) {
      headers["accept-encoding"] = "identity";
      delete headers["if-none-match"];
      delete headers["if-modified-since"];
      delete headers.range;
      delete headers["if-range"];
    }
    delete headers["x-dsh-internal"];
    delete headers["x-workasis-mode"];
    if (internalCookie) headers.cookie = internalCookie;
    if (revision !== connectionRevision || res.destroyed) {
      // No execution request has reached upstream; this lease is safe to release.
      try { await admission?.abortBeforeForward(); }
      catch (error) { console.error("[vault-ai] Pre-forward admission release failed:", error.message); }
      res.destroy();
      return;
    }
    if (buffered) {
      // Execution replies are parsed before forwarding to bind/release admission.
      // node:http does not decompress the browser's negotiated gzip/br response.
      headers["accept-encoding"] = "identity";
      delete headers["transfer-encoding"];
      headers["content-length"] = String(buffered.length);
    }
    const proxyReq = http.request(
      {
        host: "127.0.0.1",
        port: upstreamPort,
        path: internalCookie ? req.url : bootstrapPath(req),
        method: req.method,
        headers,
      },
      (proxyRes) => {
        if (mounted) proxyRes.headers = prefixHeaders(proxyRes.headers);
        // Downloaded/generated HTML must not execute as trusted application UI.
        if (mounted && !operatorPage && /^(?:text\/html|image\/svg\+xml)\b/i.test(proxyRes.headers["content-type"] ?? "")) {
          proxyRes.headers["content-security-policy"] = "sandbox; default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'";
          proxyRes.headers["x-content-type-options"] = "nosniff";
          if (/^text\/html\b/i.test(proxyRes.headers["content-type"])) proxyRes.headers["content-disposition"] = "attachment";
        }
        // An unrelated/expired native cookie must not prevent an authorized bootstrap.
        if (proxyRes.statusCode === 401 && req.method === "GET" && req.url === "/" && hasDshCookie(req)) {
          proxyRes.resume();
          void nativeCookie().then((cookie) => {
            if (revision !== connectionRevision || res.destroyed) { res.destroy(); return; }
            const headers = { location: "/", "set-cookie": [cookie], "cache-control": "no-store" };
            res.writeHead(303, mounted ? prefixHeaders(headers) : headers);
            res.end();
          }).catch(() => { if (!res.destroyed) { res.writeHead(503); res.end("Native authentication unavailable"); } });
          return;
        }
        if (admission) {
          const chunks = [];
          proxyRes.on("data", (chunk) => chunks.push(chunk));
          proxyRes.on("end", () => {
            try {
              const reply = JSON.parse(Buffer.concat(chunks).toString());
              // Bind a created session before the browser can send its first prompt.
              if (new URL(req.url, "http://localhost").pathname.endsWith("/create") || new URL(req.url, "http://localhost").pathname.endsWith("/fork")) {
                void admission.complete(reply).then(() => {
                  res.writeHead(proxyRes.statusCode ?? 502, proxyRes.headers);
                  res.end(Buffer.concat(chunks));
                }).catch((error) => { res.writeHead(503); res.end(error.message); });
              } else {
                res.writeHead(proxyRes.statusCode ?? 502, proxyRes.headers);
                res.end(Buffer.concat(chunks));
                void admission.complete(reply).catch((error) => console.error("[vault-ai]", error.message));
              }
            } catch (error) { res.writeHead(502); res.end(error.message); }
          });
          proxyRes.on("error", () => { if (!res.headersSent) res.writeHead(502); res.end("Native outcome unknown"); });
          return;
        }
        if (operatorPage && proxyRes.statusCode === 200 && /^text\/html\b/i.test(proxyRes.headers["content-type"] ?? "")) {
          const chunks = [];
          proxyRes.on("data", (chunk) => chunks.push(chunk));
          proxyRes.on("end", () => {
            const html = Buffer.concat(chunks).toString("utf8");
            if ((proxyRes.headers["content-encoding"] && proxyRes.headers["content-encoding"] !== "identity") || !/<head\b[^>]*>/i.test(html)) {
              res.writeHead(502);
              res.end("Unsupported dsh operator page");
              return;
            }
            let body;
            try {
              const injected = html.replace(/<head\b[^>]*>/i, (head) => `${head}<script src="${OPERATOR_SCRIPT_PATH}"></script>`);
              body = mounted ? prefixHtml(injected) : injected;
            } catch { res.writeHead(502); res.end("Unsupported dsh boot manifest"); return; }
            const responseHeaders = { ...proxyRes.headers, "content-length": Buffer.byteLength(body), "cache-control": "no-store" };
            delete responseHeaders.etag;
            delete responseHeaders["last-modified"];
            delete responseHeaders["transfer-encoding"];
            res.writeHead(200, responseHeaders);
            res.end(body);
          });
          proxyRes.on("error", () => { if (!res.headersSent) res.writeHead(502); res.end("Operator page unavailable"); });
          return;
        }
        res.writeHead(proxyRes.statusCode ?? 502, proxyRes.headers);
        proxyRes.pipe(res);
      },
    );
    liveSockets.add(res);
    liveSockets.add(proxyReq);
    res.on("close", () => {
      liveSockets.delete(res);
      liveSockets.delete(proxyReq);
      proxyReq.destroy();
    });
    proxyReq.on("error", () => {
      if (!res.headersSent) res.writeHead(502);
      res.end("upstream unavailable");
    });
    if (buffered) proxyReq.end(buffered);
    else req.pipe(proxyReq);
  });

  server.on("upgrade", async (req, socket, head) => {
    const mounted = req.url?.startsWith("/dsh/");
    if (mounted) {
      if (!sameOrigin(req)) { socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n"); return; }
      req.url = req.url.slice(4);
    }
    const revision = connectionRevision;
    if (!(await authorized(req)) || (allowWhileDisabled !== undefined && !(await allowWhileDisabled(req)))) {
      socket.end("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
      return;
    }
    let internalCookie;
    if (verifyInternal?.(req.headers["x-dsh-internal"])) {
      try { internalCookie = (await nativeCookie()).split(";")[0]; }
      catch {
        socket.end("HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
        return;
      }
    }
    if (revision !== connectionRevision || socket.destroyed) { socket.destroy(); return; }
    const upstream = net.connect(upstreamPort, "127.0.0.1", () => {
      const headers = rewrittenHeaders(req);
      delete headers["x-dsh-internal"];
      delete headers["x-workasis-mode"];
      if (internalCookie) headers.cookie = internalCookie;
      const lines = [`${req.method} ${req.url} HTTP/${req.httpVersion}`];
      for (const [name, value] of Object.entries(headers)) {
        if (value !== undefined) lines.push(`${name}: ${value}`);
      }
      upstream.write(lines.join("\r\n") + "\r\n\r\n");
      if (head !== undefined && head.length > 0) upstream.write(head);
      upstream.pipe(socket);
      socket.pipe(upstream);
    });
    liveSockets.add(socket);
    liveSockets.add(upstream);
    const drop = () => {
      liveSockets.delete(socket);
      liveSockets.delete(upstream);
    };
    socket.on("close", drop);
    upstream.on("close", drop);
    upstream.on("error", () => socket.destroy());
    socket.on("error", () => upstream.destroy());
  });

  /** 掐断全部已建立连接(撤销纪元/全局关闭用)。 */
  let connectionRevision = 0;
  server.closeAllSockets = () => {
    connectionRevision++;
    streams.closeAll();
    for (const s of liveSockets) s.destroy();
    liveSockets.clear();
  };
  server.on("close", () => streams.dispose());

  return server;
}
