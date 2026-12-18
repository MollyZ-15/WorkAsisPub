import { describe, expect, it } from "vitest";
import http from "node:http";
import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import { runInNewContext } from "node:vm";
import { encode } from "next-auth/jwt";
import { createAuthProxy, createSessionVerifier, parseCookieHeader, requestedDomain } from "../../server/dsh-auth-proxy.mjs";

const UPSTREAM_AUTHORITY = "127.0.0.1";

/** 启动一个记录请求的假上游,返回固定响应。 */
function fakeUpstream(handler: (req: http.IncomingMessage, res: http.ServerResponse) => void) {
  const server = http.createServer(handler);
  return new Promise<http.Server>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve(server));
  });
}

function listen(server: http.Server): Promise<number> {
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve((server.address() as { port: number }).port));
  });
}

function close(server: http.Server): Promise<void> {
  return new Promise((resolve) => {
    server.close(() => resolve());
  });
}

function portOf(server: http.Server): number {
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("server not listening");
  return address.port;
}

const VALID = async (token: string) => token === "good-jwt";
const authedCookie = "authjs.session-token=good-jwt";

async function request(
  port: number,
  { path = "/", cookie, headers = {}, method = "GET" }: { path?: string; cookie?: string; headers?: Record<string, string>; method?: string } = {},
) {
  const res = await fetch(`http://127.0.0.1:${port}${path}`, {
    method,
    redirect: "manual",
    headers: { ...(cookie !== undefined ? { cookie } : {}), ...headers },
  });
  const text = await res.text();
  return { status: res.status, text, headers: res.headers };
}

describe("parseCookieHeader", () => {
  it("解析 cookie 头为键值对", () => {
    expect(parseCookieHeader("a=1; b=two")).toEqual({ a: "1", b: "two" });
  });
  it("空/缺失时返回空对象", () => {
    expect(parseCookieHeader(undefined)).toEqual({});
  });
});

describe("requestedDomain", () => {
  it("只认明确的 life/work,其余一律按「未表态」", () => {
    expect(requestedDomain({ "x-workasis-mode": "work" })).toBe("work");
    expect(requestedDomain({ "x-workasis-mode": "life" })).toBe("life");
    expect(requestedDomain({ "x-workasis-mode": "Work" })).toBeUndefined();
    expect(requestedDomain({ "x-workasis-mode": "all" })).toBeUndefined();
    expect(requestedDomain({ "x-workasis-mode": "" })).toBeUndefined();
    expect(requestedDomain({})).toBeUndefined();
    expect(requestedDomain(undefined)).toBeUndefined();
  });
});

/** 取到注入脚本原文:它跑在浏览器里,这里用 vm 提供一个与浏览器同形的全局。 */
async function bootOperatorScript() {
  const upstream = await fakeUpstream((_req, res) => {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end('<!doctype html><html><head></head><body>模型</body></html>');
  });
  const proxy = createAuthProxy({ upstreamPort: portOf(upstream), verifySession: VALID, getLaunchToken: () => undefined });
  const port = await listen(proxy);
  try {
    const page = await request(port, { cookie: authedCookie });
    const src = page.text.match(/<script src="([^"]+)"><\/script>/)?.[1];
    if (src === undefined) throw new Error("operator script not injected");
    return { text: (await request(port, { path: src, cookie: authedCookie })).text };
  } finally { await close(proxy); await close(upstream); }
}

describe("dsh-auth-proxy", () => {
  it("does not execute non-operator HTML artifacts with the application's origin", async () => {
    const upstream = await fakeUpstream((_req, res) => { res.setHeader("content-type", "text/html"); res.end("<script>parent.fetch('/api/private')</script>"); });
    const proxy = createAuthProxy({ upstreamPort: portOf(upstream), verifySession: VALID, getLaunchToken: () => undefined });
    const port = await listen(proxy);
    try {
      const artifact = await request(port, { path: "/dsh/api/artifact", cookie: authedCookie });
      expect(artifact.headers.get("content-security-policy")).toContain("sandbox");
      expect(artifact.headers.get("content-disposition")).toBe("attachment");
    } finally { await close(proxy); await close(upstream); }
  });
  it("serves the mounted page and confines upstream redirects and credentials to /dsh/", async () => {
    const seen: string[] = [];
    const upstream = await fakeUpstream((req, res) => {
      seen.push(req.url!);
      if (req.url === "/login") { res.writeHead(303, { location: "/", "set-cookie": "dsh-auth-x=y; Path=/; HttpOnly" }); res.end(); return; }
      res.setHeader("content-type", "text/html");
      res.end('<head><script src="/plugins/??boot/client.js"></script></head>');
    });
    const proxy = createAuthProxy({ upstreamPort: portOf(upstream), verifySession: VALID, getLaunchToken: () => undefined });
    const port = await listen(proxy);
    try {
      const page = await request(port, { path: "/dsh/", cookie: authedCookie });
      expect(page.text).toContain('src="/dsh/workasis-prefix.js"');
      expect(page.text).toContain('src="/dsh/workasis-operator.js"');
      expect(page.text).toContain('src="/dsh/plugins/??boot/client.js"');
      const script = await request(port, { path: "/dsh/workasis-prefix.js", cookie: authedCookie });
      expect(script.headers.get("content-type")).toContain("javascript");
      const login = await request(port, { path: "/dsh/login", cookie: authedCookie });
      expect(login.headers.get("location")).toBe("/dsh/");
      expect(login.headers.get("set-cookie")).toContain("Path=/dsh/");
      expect(seen).toEqual(["/", "/login"]);
      const foreign = await request(port, { path: "/dsh/api/test", cookie: authedCookie, method: "POST", headers: { origin: "https://evil.example" } });
      expect(foreign.status).toBe(403);
    } finally { await close(proxy); await close(upstream); }
  });
  it.each(["/", "/?operator=1", "/index.html"])("boots remote operator page %s before dsh without replacing the HTTP transport", async (path) => {
    const html = '<!doctype html><html><head><script type="module" src="/assets/app.js"></script></head><body>模型</body></html>';
    const upstream = await fakeUpstream((req, res) => {
      if (req.headers["if-none-match"]) { res.writeHead(304); res.end(); return; }
      const compressed = req.headers["accept-encoding"]?.includes("gzip");
      const body = compressed ? gzipSync(html) : Buffer.from(html);
      res.writeHead(200, { "content-type": "text/html; charset=utf-8", "content-length": body.length,
        etag: '"original"', ...(compressed ? { "content-encoding": "gzip" } : {}) });
      res.end(body);
    });
    const proxy = createAuthProxy({ upstreamPort: portOf(upstream), verifySession: VALID, getLaunchToken: () => undefined });
    const port = await listen(proxy);
    try {
      const page = await request(port, { path, cookie: authedCookie, headers: { host: "192.168.1.10:3082", "accept-encoding": "gzip", "if-none-match": '"original"' } });
      const script = page.text.match(/<script src="([^"]+)"><\/script>/);
      expect(script).not.toBeNull();
      expect(page.text.indexOf(script![0])).toBeLessThan(page.text.indexOf('<script type="module"'));
      expect(page.text).toContain("模型");
      expect(page.headers.get("content-length")).toBe(String(Buffer.byteLength(page.text)));
      expect(page.headers.get("etag")).toBeNull();
      expect(page.headers.get("cache-control")).toBe("no-store");
      const bootstrap = await request(port, { path: script![1], cookie: authedCookie });
      expect(bootstrap.headers.get("content-type")).toContain("javascript");
      // 浏览器全局:脚本就在浏览器里跑,vm 上下文要给它同形的环境。
      const context = { fetch, Headers, URLSearchParams, __DSH_TRANSPORT__: undefined as undefined | { ownsHost: boolean; fetch: typeof fetch } };
      runInNewContext(bootstrap.text, context);
      expect(context.__DSH_TRANSPORT__?.ownsHost).toBe(true);
      const response = await context.__DSH_TRANSPORT__!.fetch(`http://127.0.0.1:${port}/api/ping`, { headers: { cookie: authedCookie } });
      expect(response.status).toBe(200);
      expect((await request(port, { path: script![1] })).status).toBe(401);
    } finally { await close(proxy); await close(upstream); }
  });

  it("注入脚本给每次请求带上当前模式,并跟随 postMessage 切换", async () => {
    const { text } = await bootOperatorScript();
    const modes: Array<string | null> = [];
    const listeners: Array<(event: { data?: unknown }) => void> = [];
    type Tagged = (input: unknown, init?: { headers?: HeadersInit; method?: string }) => Promise<Response>;
    const context = {
      Headers, URLSearchParams,
      location: { hash: "#workasis-root=%2Fvault&workasis-mode=work" },
      fetch: async (_input: unknown, init?: { headers?: HeadersInit }) => {
        modes.push(new Headers(init?.headers).get("x-workasis-mode"));
        return Response.json({ ok: true });
      },
      addEventListener: (type: string, listener: (event: { data?: unknown }) => void) => {
        if (type === "message") listeners.push(listener);
      },
      __DSH_TRANSPORT__: undefined as undefined | { ownsHost: boolean; fetch: Tagged },
    };
    runInNewContext(text, context);
    const tagged = context.__DSH_TRANSPORT__!.fetch;
    // 原生侧忽略 __DSH_TRANSPORT__ 时走的就是全局 fetch,两处必须是同一个包裹。
    expect(context.fetch).toBe(tagged);
    await tagged("http://127.0.0.1/api/session/create", { method: "POST" });
    await tagged("http://127.0.0.1/api/session/create", { headers: { "content-type": "application/json" } });
    // 开窗时哈希里的模式决定第一次 RPC——它必须已经就位。
    expect(modes).toEqual(["work", "work"]);
    expect(listeners).toHaveLength(1);
    listeners[0]({ data: { type: "workasis-mode", mode: "life" } });
    await tagged("http://127.0.0.1/api/session/create");
    listeners[0]({ data: { type: "workasis-mode", mode: "bogus" } });
    await tagged("http://127.0.0.1/api/session/create");
    expect(modes.slice(2)).toEqual(["life", "life"]);
    expect(modes.every((mode) => mode !== null)).toBe(true);
  });

  it("把声明模式交给准入,且不把它转给 dsh", async () => {
    const seen: http.IncomingHttpHeaders[] = [];
    const upstream = await fakeUpstream((req, res) => {
      seen.push(req.headers);
      res.end(JSON.stringify({ result: { ok: true, value: { sessionId: "new" } } }));
    });
    const admitted: Array<[string, string | undefined]> = [];
    const proxy = createAuthProxy({ upstreamPort: portOf(upstream), verifySession: VALID, getLaunchToken: () => undefined,
      vaultAdmission: { admit: async (method, _body, domain) => {
        admitted.push([method, domain]);
        return { abortBeforeForward: async () => {}, complete: async () => {} };
      } },
    });
    const port = await listen(proxy);
    const create = (mode: string) => fetch(`http://127.0.0.1:${port}/api/session/create`, {
      method: "POST", headers: { cookie: authedCookie, "content-type": "application/json", "x-workasis-mode": mode },
      body: JSON.stringify({ method: "session/create", payload: { args: { request: {} } } }),
    });
    try {
      expect((await create("work")).status).toBe(200);
      expect(admitted).toEqual([["session/create", "work"]]);
      // dsh 侧不认识这个头:它是应用与代理之间的说法,不能外泄给模型运行时。
      expect(seen[0]?.["x-workasis-mode"]).toBeUndefined();
      // 非法/缺省值不是 domain,是「没表态」——由应用落默认归属,代理不替它猜。
      expect((await create("bogus")).status).toBe(200);
      expect(admitted[1]).toEqual(["session/create", undefined]);
    } finally { await close(proxy); await close(upstream); }
  });

  it("leaves non-entry HTML untouched and fails closed for an incompatible entry page", async () => {
    const upstream = await fakeUpstream((_req, res) => {
      res.writeHead(200, { "content-type": "text/html" });
      res.end("<html><body>No boot head</body></html>");
    });
    const proxy = createAuthProxy({ upstreamPort: portOf(upstream), verifySession: VALID, getLaunchToken: () => undefined });
    const port = await listen(proxy);
    try {
      expect((await request(port, { cookie: authedCookie })).status).toBe(502);
      const other = await request(port, { path: "/asset.html", cookie: authedCookie });
      expect(other.status).toBe(200);
      expect(other.text).toBe("<html><body>No boot head</body></html>");
    } finally { await close(proxy); await close(upstream); }
  });

  it("replaces stale native cookies only after WorkAsis authorization", async () => {
    const upstream = await fakeUpstream((req, res) => {
      if (req.url === "/?token=launch-token") {
        res.writeHead(303, { location: "/", "set-cookie": "dsh-auth-current=fresh; Path=/; HttpOnly" });
        res.end();
      } else if (req.headers.cookie?.includes("dsh-auth-current=fresh")) res.end("native ready");
      else { res.writeHead(401); res.end("unauthorized"); }
    });
    const proxy = createAuthProxy({ upstreamPort: portOf(upstream), verifySession: VALID,
      getLaunchToken: () => "launch-token", verifyInternal: (value) => value === "internal-secret" });
    const port = await listen(proxy);
    try {
      const stale = await request(port, { cookie: `${authedCookie}; dsh-auth-old=expired` });
      expect(stale.status).toBe(303);
      expect(stale.headers.get("location")).toBe("/");
      expect(stale.headers.get("set-cookie")).toContain("dsh-auth-current=fresh");
      expect((await request(port, { cookie: "dsh-auth-old=expired" })).status).toBe(401);
      const rpc = await request(port, { path: "/api/session/modelCatalog", method: "POST",
        headers: { "x-dsh-internal": "internal-secret" } });
      expect(rpc.status).toBe(200);
      expect(rpc.text).toBe("native ready");
      expect(rpc.headers.get("set-cookie")).toBeNull();
    } finally { await close(proxy); await close(upstream); }
  });

  it("authDisabled 时无 cookie 也直接放行(免登录部署)", async () => {
    const upstream = await fakeUpstream((req, res) => {
      res.writeHead(200); res.end(`upstream saw ${req.url}`);
    });
    const proxy = createAuthProxy({ upstreamPort: portOf(upstream), authDisabled: true,
      verifySession: async () => false, getLaunchToken: () => "launch-token" });
    const port = await listen(proxy);
    try {
      const res = await request(port, { path: "/api/ping" });
      expect(res.status).toBe(200);
      expect(res.text).toBe("upstream saw /api/ping");
    } finally { await close(proxy); await close(upstream); }
  });

  it.each(["authjs.session-token", "__Secure-authjs.session-token"])("preserves the salt for real %s JWTs", async (name) => {
    const secret = "test-secret-only";
    const token = await encode({ token: { sub: "owner", aiEpoch: 0 }, secret, salt: name });
    let epoch = 0;
    const upstream = await fakeUpstream((_req, res) => res.end("ok"));
    const proxy = createAuthProxy({ upstreamPort: portOf(upstream), getLaunchToken: () => undefined,
      verifySession: createSessionVerifier({ secret, policyUrl: "http://app/policy", internalSecret: "test",
        fetchImpl: async () => Response.json({ epoch }),
      }),
    });
    const port = await listen(proxy);
    try {
      expect((await request(port, { cookie: `${name}=${token}` })).status).toBe(200);
      epoch = 1;
      expect((await request(port, { cookie: `${name}=${token}` })).status).toBe(401);
    } finally { await close(proxy); await close(upstream); }
  });

  it("revocation closes an active HTTP stream as well as websocket tunnels", async () => {
    const upstream = await fakeUpstream((_req, res) => { res.writeHead(200); res.write("streaming"); });
    const proxy = createAuthProxy({ upstreamPort: portOf(upstream), verifySession: VALID, getLaunchToken: () => undefined });
    const port = await listen(proxy);
    const controller = new AbortController();
    try {
      const response = await fetch(`http://127.0.0.1:${port}/events`, { headers: { cookie: authedCookie }, signal: controller.signal });
      const reader = response.body!.getReader();
      await reader.read();
      const ended = reader.read().then(() => true, () => true);
      proxy.closeAllSockets();
      expect(await Promise.race([ended, new Promise((r) => setTimeout(() => r(false), 150))])).toBe(true);
    } finally { controller.abort(); proxy.closeAllConnections(); upstream.closeAllConnections(); await close(proxy); await close(upstream); }
  });
  it("native execution is not forwarded when vault admission rejects it", async () => {
    let touched = false;
    const upstream = await fakeUpstream((_req, res) => { touched = true; res.end("ok"); });
    const proxy = createAuthProxy({ upstreamPort: portOf(upstream), verifySession: VALID, getLaunchToken: () => undefined,
      vaultAdmission: { admit: async () => { throw new Error("historical conversation"); } },
    });
    const port = await listen(proxy);
    try {
      const response = await fetch(`http://127.0.0.1:${port}/api/session/prompt`, {
        method: "POST", headers: { cookie: authedCookie, "content-type": "application/json" },
        body: JSON.stringify({ method: "session/prompt", payload: { args: { request: { sessionId: "old" } } } }),
      });
      expect(response.status).toBe(409);
      expect(await response.text()).toContain("historical");
      expect(touched).toBe(false);
    } finally { await close(proxy); await close(upstream); }
  });

  it("creation response waits for durable session binding", async () => {
    let forwarded = "";
    const upstream = await fakeUpstream((req, res) => {
      req.on("data", (chunk) => { forwarded += chunk; });
      req.on("end", () => res.end(JSON.stringify({ result: { ok: true, value: { sessionId: "new" } } })));
    });
    let bound = false;
    const proxy = createAuthProxy({ upstreamPort: portOf(upstream), verifySession: VALID, getLaunchToken: () => undefined,
      vaultAdmission: { admit: async (_method, body) => {
        const rpc = body as { payload: { args: { request: unknown } } };
        rpc.payload.args.request = { cwd: "/isolated/generation" };
        return { abortBeforeForward: async () => {}, complete: async () => { await new Promise((r) => setTimeout(r, 10)); bound = true; } };
      } },
    });
    const port = await listen(proxy);
    try {
      const response = await fetch(`http://127.0.0.1:${port}/api/session/create`, {
        method: "POST", headers: { cookie: authedCookie, "content-type": "application/json" },
        body: JSON.stringify({ method: "session/create", payload: { args: { request: {} } } }),
      });
      expect((await response.json()).result.value.sessionId).toBe("new");
      expect(bound).toBe(true);
      expect(JSON.parse(forwarded).payload.args.request).toEqual({ cwd: "/isolated/generation" });
    } finally { await close(proxy); await close(upstream); }
  });
  it("binds execution replies even when the browser accepts gzip", async () => {
    const reply = { result: { ok: true, value: { sessionId: "compressed-session" } } };
    const upstream = await fakeUpstream((req, res) => {
      const body = JSON.stringify(reply);
      if (req.headers["accept-encoding"]?.includes("gzip")) {
        res.writeHead(200, { "content-encoding": "gzip" });
        res.end(gzipSync(body));
      } else res.end(body);
    });
    let bound: unknown;
    const proxy = createAuthProxy({ upstreamPort: portOf(upstream), verifySession: VALID, getLaunchToken: () => undefined,
      vaultAdmission: { admit: async () => ({ abortBeforeForward: async () => {}, complete: async reply => { bound = reply; } }) },
    });
    const port = await listen(proxy);
    try {
      const response = await fetch(`http://127.0.0.1:${port}/api/session/create`, {
        method: "POST", headers: { cookie: authedCookie, "content-type": "application/json", "accept-encoding": "gzip, deflate, br" },
        body: JSON.stringify({ method: "session/create", payload: { args: { request: {} } } }),
      });
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual(reply);
      expect(bound).toEqual(reply);
    } finally { await close(proxy); await close(upstream); }
  });
  it("无会话 cookie 一律 401,不触达上游", async () => {
    let touched = false;
    const upstream = await fakeUpstream((req, res) => {
      touched = true;
      res.end("ok");
    });
    const proxy = createAuthProxy({
      upstreamPort: portOf(upstream),
      verifySession: VALID,
      getLaunchToken: () => "launch-token",
    });
    const port = await listen(proxy);

    const root = await request(port);
    expect(root.status).toBe(401);
    const api = await request(port, { path: "/api/session/list", method: "POST" });
    expect(api.status).toBe(401);
    expect(touched).toBe(false);

    await close(proxy);
    await close(upstream);
  });

  it("无效 JWT 401,有效 JWT 放行并改写 Host/Origin", async () => {
    let seen: { host: string | undefined; origin: string | undefined; url: string | undefined } | null = null;
    const upstream = await fakeUpstream((req, res) => {
      seen = { host: req.headers.host, origin: req.headers.origin, url: req.url };
      res.end("ok");
    });
    const proxy = createAuthProxy({
      upstreamPort: portOf(upstream),
      verifySession: VALID,
      getLaunchToken: () => "launch-token",
    });
    const port = await listen(proxy);

    const bad = await request(port, { path: "/x", cookie: "authjs.session-token=bad" });
    expect(bad.status).toBe(401);

    const good = await request(port, {
      path: "/assets/app.js",
      cookie: authedCookie,
      headers: { origin: `http://localhost:${port}`, host: `localhost:${port}` },
    });
    expect(good.status).toBe(200);
    const got = seen as { host?: string; origin?: string } | null;
    expect(got?.host).toBe(`${UPSTREAM_AUTHORITY}:${portOf(upstream)}`);
    expect(got?.origin).toBe(`http://${UPSTREAM_AUTHORITY}:${portOf(upstream)}`);

    await close(proxy);
    await close(upstream);
  });

  it("浏览器无 dsh cookie 访问根路径时注入启动 token;dsh cookie 在场时不注入", async () => {
    const urls: Array<string | undefined> = [];
    const upstream = await fakeUpstream((req, res) => {
      urls.push(req.url);
      res.writeHead(303, { location: "/" });
      res.end();
    });
    const proxy = createAuthProxy({
      upstreamPort: portOf(upstream),
      verifySession: VALID,
      getLaunchToken: () => "launch-token",
    });
    const port = await listen(proxy);

    await request(port, { cookie: authedCookie });
    expect(urls[0]).toBe("/?token=launch-token");

    await request(port, { cookie: `${authedCookie}; dsh-auth-abc=v1.x.y` });
    expect(urls[1]).toBe("/");

    await close(proxy);
    await close(upstream);
  });

  it("内部服务凭据(x-dsh-internal)可免 JWT 通过", async () => {
    let touched = false;
    const upstream = await fakeUpstream((req, res) => {
      if (req.url === "/?token=t") {
        res.writeHead(303, { location: "/", "set-cookie": "dsh-auth-current=fresh; Path=/; HttpOnly" });
        res.end();
        return;
      }
      touched = true;
      res.end("ok");
    });
    const proxy = createAuthProxy({
      upstreamPort: portOf(upstream),
      verifySession: VALID,
      getLaunchToken: () => "t",
      verifyInternal: (v) => v === "internal-secret",
    });
    const port = await listen(proxy);

    const noHeader = await request(port, { path: "/api/session/list", method: "POST" });
    expect(noHeader.status).toBe(401);
    const wrongHeader = await request(port, {
      path: "/api/session/list",
      method: "POST",
      headers: { "x-dsh-internal": "nope" },
    });
    expect(wrongHeader.status).toBe(401);
    const internal = await request(port, {
      path: "/api/session/list",
      method: "POST",
      headers: { "x-dsh-internal": "internal-secret" },
    });
    expect(internal.status).toBe(200);
    expect(touched).toBe(true);

    await close(proxy);
    await close(upstream);
  });

  it("verifySession 抛错时按 401 处理(fail-closed)", async () => {
    const upstream = await fakeUpstream((req, res) => res.end("ok"));
    const proxy = createAuthProxy({
      upstreamPort: portOf(upstream),
      verifySession: async () => {
        throw new Error("secret missing");
      },
      getLaunchToken: () => "t",
    });
    const port = await listen(proxy);
    const res = await request(port, { cookie: authedCookie });
    expect(res.status).toBe(401);
    await close(proxy);
    await close(upstream);
  });

  it("WebSocket upgrade:未认证拒绝,已认证隧道转发握手", async () => {
    // 假上游:完成 WS 握手后 echo 一帧
    const upstream = http.createServer();
    const upstreamSockets = new Set<import("node:stream").Duplex>();
    upstream.on("upgrade", (req, socket) => {
      upstreamSockets.add(socket);
      socket.on("close", () => upstreamSockets.delete(socket));
      const key = req.headers["sec-websocket-key"];
      const accept = createHash("sha1")
        .update(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11")
        .digest("base64");
      socket.write(
        "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n" +
          `Sec-WebSocket-Accept: ${accept}\r\n\r\n`,
      );
      socket.on("data", (d) => socket.write(d));
    });
    await new Promise<void>((r) => upstream.listen(0, "127.0.0.1", () => r()));

    const proxy = createAuthProxy({
      upstreamPort: portOf(upstream),
      verifySession: VALID,
      getLaunchToken: () => "t",
    });
    const port = await listen(proxy);

    // 未认证 upgrade
    const denied = await new Promise((resolve) => {
      const req = http.request({
        port,
        path: "/api/remote.mux",
        headers: { connection: "upgrade", upgrade: "websocket", "sec-websocket-key": "k", "sec-websocket-version": "13" },
      });
      req.on("response", (res) => resolve(res.statusCode));
      req.end();
    });
    expect(denied).toBe(401);

    // 已认证 upgrade:应完成握手(101)
    const accepted = await new Promise((resolve) => {
      const req = http.request({
        port,
        path: "/api/remote.mux",
        headers: {
          connection: "upgrade",
          upgrade: "websocket",
          "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==",
          "sec-websocket-version": "13",
          cookie: authedCookie,
        },
      });
      req.on("upgrade", (res, socket) => {
        socket.destroy();
        resolve(res.statusCode);
      });
      req.on("response", (res) => resolve(res.statusCode));
      req.end();
    });
    expect(accepted).toBe(101);

    // upgraded socket 不受 server.close() 管理,显式掐断
    proxy.closeAllSockets();
    for (const s of upstreamSockets) s.destroy();
    await close(proxy);
    await close(upstream);
  });

  it("WebSocket upgrade:内部凭据注入 nativeCookie 并剥除 x-dsh-internal", async () => {
    // 假上游:HTTP 处理 token 引导(303 + dsh cookie);upgrade 记录请求头并完成握手
    let seen: { cookie: string | undefined; internal: string | undefined } | null = null;
    const upstream = http.createServer((req, res) => {
      if (req.url === "/?token=launch-token") {
        res.writeHead(303, { location: "/", "set-cookie": "dsh-auth-current=fresh; Path=/; HttpOnly" });
        res.end();
        return;
      }
      res.writeHead(401);
      res.end();
    });
    const upstreamSockets = new Set<import("node:stream").Duplex>();
    upstream.on("upgrade", (req, socket) => {
      upstreamSockets.add(socket);
      socket.on("close", () => upstreamSockets.delete(socket));
      seen = { cookie: req.headers.cookie, internal: req.headers["x-dsh-internal"] as string | undefined };
      const key = req.headers["sec-websocket-key"];
      const accept = createHash("sha1")
        .update(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11")
        .digest("base64");
      socket.write(
        "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n" +
          `Sec-WebSocket-Accept: ${accept}\r\n\r\n`,
      );
    });
    await new Promise<void>((r) => upstream.listen(0, "127.0.0.1", () => r()));

    const proxy = createAuthProxy({
      upstreamPort: portOf(upstream),
      verifySession: VALID,
      getLaunchToken: () => "launch-token",
      verifyInternal: (value) => value === "internal-secret",
    });
    const port = await listen(proxy);

    const accepted = await new Promise((resolve) => {
      const req = http.request({
        port,
        path: "/api/remote.mux",
        headers: {
          connection: "upgrade",
          upgrade: "websocket",
          "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==",
          "sec-websocket-version": "13",
          "x-dsh-internal": "internal-secret",
        },
      });
      req.on("upgrade", (res, socket) => {
        socket.destroy();
        resolve(res.statusCode);
      });
      req.on("response", (res) => resolve(res.statusCode));
      req.end();
    });
    expect(accepted).toBe(101);
    expect(seen).not.toBeNull();
    expect((seen as unknown as { cookie: string }).cookie).toBe("dsh-auth-current=fresh");
    expect((seen as unknown as { internal: string | undefined }).internal).toBeUndefined();

    proxy.closeAllSockets();
    for (const s of upstreamSockets) s.destroy();
    await close(proxy);
    await close(upstream);
  });
});
