// Real DSH + real Caddy + Chromium; isolated home/workspace, no model credentials.
const http = require("node:http");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const { spawn } = require("node:child_process");
const { pathToFileURL } = require("node:url");
const assert = require("node:assert/strict");
const { chromium } = require("../playwright.cjs");
async function listen(server) {
  await new Promise((r, j) => {
    server.once("error", j);
    server.listen(0, "127.0.0.1", r);
  });
  return server.address().port;
}
async function allocate() {
  const s = http.createServer();
  const p = await listen(s);
  await new Promise((r) => s.close(r));
  return p;
}
(async () => {
  const root = path.resolve(__dirname, "../..");
  const home = await fs.mkdtemp(
    path.join(os.tmpdir(), "workasis-same-origin-"),
  );
  const [internal, port] = await Promise.all([allocate(), allocate()]);
  const { createAuthProxy } = await import(
    pathToFileURL(path.join(root, "server/dsh-auth-proxy.mjs"))
  );
  const app = http.createServer((req, res) => {
    res.setHeader("content-type", "text/html");
    res.end(
      req.url === "/"
        ? '<iframe style="width:100%;height:900px" src="/dsh/"></iframe>'
        : "application:" + req.url,
    );
  });
  let token,
    log = "";
  const env = {
    PATH: process.env.PATH,
    HOME: home,
    TMPDIR: home,
    DSH_HOME: path.join(home, "dsh"),
    DSH_WORKSPACE: home,
  };
  const dsh = spawn(
    process.execPath,
    [
      path.join(root, "node_modules/@deepseek-ai/dsh/lib/bin.js"),
      "--profile",
      "web",
      "--host",
      "127.0.0.1",
      "--port",
      String(internal),
      "--no-open",
    ],
    { cwd: home, env, stdio: ["ignore", "pipe", "pipe"] },
  );
  dsh.stdout.on("data", (b) => {
    log += b;
    token = log.match(/[?&]token=([A-Za-z0-9_-]+)/)?.[1];
  });
  dsh.stderr.on("data", (b) => {
    log += b;
  });
  const proxy = createAuthProxy({
    upstreamPort: internal,
    authDisabled: true,
    verifySession: async () => false,
    getLaunchToken: () => token,
  });
  const appPort = await listen(app),
    proxyPort = await listen(proxy);
  const config = path.join(home, "Caddyfile");
  await fs.writeFile(
    config,
    (await fs.readFile(path.join(root, "server/Caddyfile"), "utf8")).replace(
      ":8080 {",
      `http://127.0.0.1:${port} {`,
    ),
  );
  const caddy = spawn(
    process.env.CADDY_BIN || "caddy",
    ["run", "--config", config, "--adapter", "caddyfile"],
    {
      env: {
        PATH: process.env.PATH,
        HOME: home,
        APP_UPSTREAM: `127.0.0.1:${appPort}`,
        DSH_UPSTREAM: `127.0.0.1:${proxyPort}`,
        PUBLIC_SCHEME: "http",
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  let gatewayLog = "";
  caddy.stderr.on("data", (b) => {
    gatewayLog += b;
  });
  caddy.on("error", (e) => {
    gatewayLog += e.message;
  });
  let browser;
  try {
    const deadline = Date.now() + 60000;
    while (!token && dsh.exitCode === null && Date.now() < deadline)
      await new Promise((r) => setTimeout(r, 200));
    assert(
      token,
      "DSH did not start: " +
        log.replace(/[?&]token=[A-Za-z0-9_-]+/g, "?token=<redacted>"),
    );
    const auth = await fetch(`http://127.0.0.1:${internal}/?token=${token}`, {
      redirect: "manual",
    });
    const cookie = auth.headers
      .getSetCookie()
      .map((c) => c.split(";")[0])
      .join("; ");
    await auth.arrayBuffer();
    const rpc = async (method, request) => {
      const response = await fetch(
        `http://127.0.0.1:${internal}/api/${method}`,
        {
          method: "POST",
          headers: { cookie, "content-type": "application/json" },
          body: JSON.stringify({
            type: "client-request",
            rpcId: crypto.randomUUID(),
            method,
            payload: { args: { request } },
          }),
        },
      );
      const reply = await response.json();
      assert(reply.result?.ok, `${method} failed: ${JSON.stringify(reply)}`);
      return reply.result.value;
    };
    const fixtureVault = path.join(home, "fixture-vault");
    await fs.mkdir(fixtureVault);
    await fs.writeFile(
      path.join(fixtureVault, "example.md"),
      "Isolated fixture data",
    );
    const workspace = await rpc("workspace/create", { path: fixtureVault });
    const history = await rpc("session/create", {
      workspaceId: workspace.workspace.workspaceId,
    });
    await rpc("session/rename", {
      sessionId: history.sessionId,
      title: "Fixture history",
    });
    for (let i = 0; i < 50; i++) {
      try {
        if ((await fetch(`http://127.0.0.1:${port}/`)).ok) break;
      } catch {}
      await new Promise((r) => setTimeout(r, 100));
    }
    assert.equal(
      (await fetch(`http://127.0.0.1:${port}/api/internal/ai-policy`)).status,
      404,
    );
    assert.equal(
      await (await fetch(`http://127.0.0.1:${port}/mcp`)).text(),
      "application:/mcp",
    );
    browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    const blocked = !!process.env.BLOCK_DSH_WS;
    if (blocked)
      await page.routeWebSocket("**/api/remote.mux", (ws) => {
        if(process.env.BLOCK_DSH_WS !== "silent")ws.close({ code: 1008, reason: "Simulated company proxy" });
      });
    const failed = [],
      errors = [],
      requests = [],
      sockets = [],
      debugFrames = [],
      httpFrames = [];
    page.on("request", (r) => requests.push(r.url()));
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("response", (r) => {
      if (r.status() >= 400) failed.push(`${r.status()} ${r.url()}`);
      if (r.url().includes("/workasis-stream?") && r.status() === 200)
        void r
          .json()
          .then((v) => httpFrames.push(...v.messages))
          .catch(() => {});
    });
    page.on("websocket", (ws) => {
      sockets.push(ws.url());
      ws.on("framesent", (f) =>
        debugFrames.push(["sent", String(f.payload).slice(0, 1200)]),
      );
      ws.on("framereceived", (f) =>
        debugFrames.push(["received", String(f.payload).slice(0, 1200)]),
      );
      ws.on("socketerror", (e) => debugFrames.push(["error", String(e)]));
    });
    await page.goto(`http://127.0.0.1:${port}/`);
    const frame = page.frameLocator("iframe");
    await frame.locator("#root > *").first().waitFor({ timeout: 45000 });
    const notice = frame.getByRole("button", { name: "Continue", exact: true });
    if (await notice.isVisible()) await notice.click();
    if (!blocked)
      await page
        .frames()
        .find((f) => f.url().includes("/dsh/"))
        .evaluate(
          () =>
            new Promise((resolve, reject) => {
              const socket = new WebSocket(
                location.origin.replace("http", "ws") + "/api/remote.mux",
              );
              const timer = setTimeout(() => {
                socket.close();
                reject(new Error("WebSocket handshake timed out"));
              }, 10000);
              socket.onopen = () => {
                clearTimeout(timer);
                socket.close();
                resolve();
              };
              socket.onerror = () => {
                clearTimeout(timer);
                reject(new Error("WebSocket handshake failed"));
              };
            }),
        );
    await page.waitForTimeout(2500);
    await page.screenshot({ path: path.join(home, "before-history.png") });
    await frame
      .getByText("fixture-vault", { exact: true })
      .first()
      .waitFor({ timeout: 15000 });
    assert(
      blocked
        ? httpFrames.some((data) => data.includes("Fixture history"))
        : debugFrames.some(
            ([direction, data]) =>
              direction === "received" && data.includes("Fixture history"),
          ),
      "Session history baseline did not reach the browser",
    );
    if (blocked)
      for (let reload = 0; reload < 4; reload++) {
        const before = httpFrames.length;
        await page.reload();
        await frame
          .getByText("fixture-vault", { exact: true })
          .first()
          .waitFor({ timeout: 15000 });
        for (
          let retry = 0;
          retry < 30 &&
          !httpFrames
            .slice(before)
            .some((data) => data.includes("Fixture history"));
          retry++
        )
          await page.waitForTimeout(100);
        assert(
          httpFrames
            .slice(before)
            .some((data) => data.includes("Fixture history")),
          "Fresh page did not reload its history baseline",
        );
      }
    assert.deepEqual(errors, []);
    assert.deepEqual(failed, []);
    const dshRequests = requests.filter(
      (u) => u !== `http://127.0.0.1:${port}/`,
    );
    assert(
      dshRequests.some((u) => u.includes("/dsh/plugins/")),
      "plugin bundles did not load",
    );
    assert(
      dshRequests.some((u) => u.includes("/dsh/api/")),
      "RPC did not run",
    );
    assert(
      dshRequests.every((u) => u.startsWith(`http://127.0.0.1:${port}/dsh/`)),
      JSON.stringify(dshRequests),
    );
    if (!blocked) assert(sockets.length > 0, "No live DSH WebSocket");
    else
      assert(
        dshRequests.some((u) => u.includes("/workasis-stream?")),
        "HTTP fallback did not carry streams",
      );
    assert(
      sockets.every((u) => u.startsWith(`ws://127.0.0.1:${port}/dsh/`)),
      JSON.stringify(sockets),
    );
    await page.screenshot({ path: path.join(home, "same-origin.png") });
    console.log(
      `PASS real Caddy + DSH + Chromium (${blocked ? "WebSocket blocked, HTTP fallback" : "native WebSocket"}): workspace selected, session baseline loaded, ${dshRequests.length} same-origin resource/RPC requests, ${sockets.length} WebSocket(s), no browser errors. Screenshot: ${path.join(home, "same-origin.png")}`,
    );
  } catch (e) {
    console.error("Gateway:", gatewayLog.slice(-3000));
    throw e;
  } finally {
    await browser?.close();
    dsh.kill("SIGTERM");
    caddy.kill("SIGTERM");
    proxy.closeAllConnections();
    app.closeAllConnections();
    await Promise.all([
      new Promise((r) => proxy.close(r)),
      new Promise((r) => app.close(r)),
    ]);
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
