import { it, expect } from "vitest";
import http from "node:http";
import { WebSocketServer } from "ws";
import { encode } from "next-auth/jwt";
import { createSessionVerifier, createAuthProxy } from "../../server/dsh-auth-proxy.mjs";

it("does not resurrect a stream when revocation overlaps authentication or body parsing", async () => {
  const native = http.createServer((_req, res) => {
    res.writeHead(303, {
      location: "/",
      "set-cookie": "dsh-auth-fixture=native; Path=/",
    });
    res.end();
  });
  const sockets = new WebSocketServer({
    server: native,
    path: "/api/remote.mux",
  });
  await new Promise<void>((r) => native.listen(0, "127.0.0.1", r));
  let bodyAccepted!: () => void;
  let hold = false,
    authenticated!: () => void,
    resume!: () => void;
  const proxy = createAuthProxy({
    upstreamPort: (native.address() as { port: number }).port,
    getLaunchToken: () => "fixture",
    verifySession: async () => {
      if (hold) {
        authenticated();
        await new Promise<void>((r) => {
          resume = r;
        });
      }
      if (!hold && bodyAccepted) setImmediate(bodyAccepted);
      return true;
    },
  });
  await new Promise<void>((r) => proxy.listen(0, "127.0.0.1", r));
  const origin = `http://127.0.0.1:${(proxy.address() as { port: number }).port}`;
  const headers = {
    cookie: "authjs.session-token=owner",
    origin,
    "content-type": "application/json",
  };
  try {
    hold = true;
    const admission = new Promise<void>((r) => {
      authenticated = r;
    });
    const pending = fetch(origin + "/dsh/workasis-stream", {
      method: "POST",
      headers,
      body: "{}",
    });
    await admission;
    proxy.closeAllSockets();
    resume();
    expect((await pending).status).toBe(401);
    expect(sockets.clients.size).toBe(0);
    hold = false;
    const reading = new Promise<void>(resolve => { bodyAccepted = resolve; });
    let request!: http.ClientRequest;
    const response = new Promise<number>((resolve, reject) => {
      request = http.request(
        origin + "/dsh/workasis-stream",
        { method: "POST", headers: { ...headers, "content-length": "2" } },
        (res) => {
          res.resume();
          resolve(res.statusCode!);
        },
      );
      request.on("error", reject);
      request.write("{");
    });
    await reading;
    proxy.closeAllSockets();
    request.end("}");
    expect(await response).toBe(410);
    expect(sockets.clients.size).toBe(0);
  } finally {
    resume?.();
    proxy.closeAllSockets();
    proxy.closeAllConnections();
    for (const socket of sockets.clients) socket.terminate();
    await Promise.all([
      new Promise<void>((r) => proxy.close(() => r())),
      new Promise<void>((r) => native.close(() => r())),
    ]);
    sockets.close();
  }
});

it("bridges stream frames with owner/origin admission, credential isolation and revocation", async () => {
  const native = http.createServer((req, res) => {
    if (!req.url?.startsWith("/?token=")) {
      res.writeHead(404);
      res.end();
      return;
    }
    res.writeHead(303, {
      location: "/",
      "set-cookie": "dsh-auth-fixture=native; Path=/; HttpOnly",
    });
    res.end();
  });
  const sockets = new WebSocketServer({
    server: native,
    path: "/api/remote.mux",
  });
  sockets.on("connection", (socket, req) => {
    expect(req.headers.cookie).toBe("dsh-auth-fixture=native");
    socket.on("message", (m) => socket.send(m.toString()));
  });
  await new Promise<void>((r) => native.listen(0, "127.0.0.1", r));
  const port = (native.address() as { port: number }).port;
  const secret = "stream-fixture";
  const cookie = async (login: string) => "authjs.session-token=" + await encode({
    secret, salt: "authjs.session-token", token: { sub: "owner", aiEpoch: 0, dshLogin: login },
  });
  const original = await cookie("login-a");
  const renewed = await cookie("login-a");
  expect(renewed).not.toBe(original);
  const proxy = createAuthProxy({
    upstreamPort: port,
    getLaunchToken: () => "fixture-token",
    verifySession: createSessionVerifier({ secret, internalSecret: "test", policyUrl: "http://app/policy",
      fetchImpl: async () => Response.json({ epoch: 0 }) }),
  });
  await new Promise<void>((r) => proxy.listen(0, "127.0.0.1", r));
  const origin = `http://127.0.0.1:${(proxy.address() as { port: number }).port}`;
  const call = (
    method: string,
    id = "",
    extra: Record<string, string> = {},
    body?: unknown,
  ) =>
    fetch(`${origin}/dsh/workasis-stream${id ? `?id=${id}` : ""}`, {
      method,
      headers: {
        cookie: original,
        origin,
        "content-type": "application/json",
        ...extra,
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  try {
    expect((await call("POST", "", { cookie: "" }, {})).status).toBe(401);
    expect(
      (await call("POST", "", { origin: "https://other.invalid" }, {})).status,
    ).toBe(403);
    expect((await call("POST", "", {origin:origin.replace('http:','https:')},{})).status).toBe(403);
    expect((await call("POST", "", { origin: "" }, {})).status).toBe(403);
    const opened = await call("POST", "", {}, {});
    expect(opened.status).toBe(201);
    const { id } = await opened.json();
    expect(id).toMatch(/^[a-f0-9]{48}$/);
    for (let i = 0; i < 3; i++)
      expect((await call("POST", "", {}, {})).status).toBe(201);
    expect((await call("POST", "", {}, {})).status).toBe(429);
    expect(
      (await call("GET", id, { cookie: await cookie("login-b") }))
        .status,
    ).toBe(404);
    const polling = call("GET", id, { cookie: renewed });
    expect(
      (await call("POST", id, {}, { messages: ['{"fixture":"baseline"}'] }))
        .status,
    ).toBe(204);
    const received = await polling;
    expect(received.status).toBe(200);
    expect(await received.json()).toEqual({
      messages: ['{"fixture":"baseline"}'],
    });
    expect((await call("POST", id, {}, { messages: [{}] })).status).toBe(400);
    const revoked = call("GET", id);
    await new Promise((r) => setTimeout(r, 30));
    proxy.closeAllSockets();
    expect([404, 410]).toContain((await revoked).status);
    expect((await call("GET", id)).status).toBe(404);
  } finally {
    proxy.closeAllSockets();
    proxy.closeAllConnections();
    for (const s of sockets.clients) s.terminate();
    await Promise.all([
      new Promise<void>((r) => proxy.close(() => r())),
      new Promise<void>((r) => native.close(() => r())),
    ]);
    sockets.close();
  }
});
