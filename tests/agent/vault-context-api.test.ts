import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import { GET, POST } from "@/app/api/internal/ai-context/route";
import { initializeCurrentVaultAi } from "@/lib/vault/ai-startup";
import { setAiEnabled } from "@/lib/settings/ai";
import { vaultContext, assertAiSession, beginVaultSwitch, cancelVaultSwitch } from "@/lib/agent/vault-context";
import http from "node:http";
import { createAuthProxy } from "../../server/dsh-auth-proxy.mjs";
import { createVaultAdmission } from "../../server/dsh-vault-context.mjs";
let root: string;
beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "ai-context-api-"));
  vi.stubEnv("APP_DB_PATH", path.join(root, "app.db"));
  vi.stubEnv("VAULT_PATH", root);
  vi.stubEnv("DSH_INTERNAL_SECRET", "test-only");
  setAiEnabled(path.join(root, "app.db"), true);
  await initializeCurrentVaultAi();
});
afterEach(async () => { vi.unstubAllEnvs(); await rm(root, { recursive: true, force: true }); });
function request(body?: unknown, session = "") {
  return new Request(`http://localhost/api/internal/ai-context${session ? `?sessionId=${session}` : ""}`, {
    method: body ? "POST" : "GET", headers: { "x-dsh-internal": "test-only", "content-type": "application/json" },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
}
it("startup reconciles rules and authenticated assembly reads them for an admitted session", async () => {
  expect(await readFile(path.join(root, "CLAUDE.md"), "utf8")).toBe("@AGENTS.md\n");
  expect((await GET(new Request("http://localhost"))).status).toBe(401);
  const { lease } = await (await POST(request({ action: "acquire" }))).json();
  expect((await POST(request({ action: "bind", lease, sessionId: "new" }))).status).toBe(200);
  const response = await GET(request(undefined, "new"));
  expect(response.status).toBe(200);
  expect((await response.json()).rules).toContain("Personal/taskbook.json");
  expect((await GET(request(undefined, "historical"))).status).toBe(409);
  expect((await POST(request({ action: "release", lease }))).status).toBe(200);
});

it("browser session admission uses each selected local root and preserves durable generation binding", async () => {
  const db = path.join(root, "app.db");
  const forwarded: unknown[] = [];
  const resolvedRoots: string[] = [];
  const upstream = http.createServer(async (req, res) => {
    let text = "";
    for await (const chunk of req) text += chunk;
    forwarded.push(JSON.parse(text).payload.args.request);
    expect(() => beginVaultSwitch(db)).toThrow();
    res.end(JSON.stringify({ result: { ok: true, value: { sessionId: `new-${forwarded.length}` } } }));
  });
  await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", resolve));
  const admission = createVaultAdmission({
    contextUrl: "http://localhost/api/internal/ai-context", secret: "test-only",
    localVaultWorkspace: true, workspace: path.join(root, "isolated"),
    fetchImpl: async (url, init) => POST(new Request(url, init)),
    rpcCall: async (method: string, input: { path: string }) => {
      expect(method).toBe("workspace/create");
      expect(() => beginVaultSwitch(db)).toThrow();
      resolvedRoots.push(input.path);
      return { workspace: { workspaceId: `canonical-${resolvedRoots.length}`, path: input.path }, created: false };
    },
  });
  const proxy = createAuthProxy({ upstreamPort: (upstream.address() as { port: number }).port,
    verifySession: async () => true, getLaunchToken: () => undefined, vaultAdmission: admission });
  await new Promise<void>((resolve) => proxy.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${(proxy.address() as { port: number }).port}/api/session/create`;
  try {
    const roots = [root, path.join(root, "next vault")];
    for (const [index, selected] of roots.entries()) {
      if (index) {
        await mkdir(selected);
        vi.stubEnv("VAULT_PATH", selected);
        await initializeCurrentVaultAi();
      }
      const response = await fetch(url, { method: "POST", headers: { cookie: "authjs.session-token=test" },
        body: JSON.stringify({ method: "session/create", payload: { args: { request: {
          workspaceId: "stale-client-choice",
          ...(index ? { sessionId: "blank-from-previous-vault" } : {}),
        } } } }),
      });
      expect(response.status).toBe(200);
      const reply = await response.json();
      expect(forwarded[index]).toEqual({ workspaceId: `canonical-${index + 1}` });
      expect(resolvedRoots[index]).toBe(selected);
      expect(assertAiSession(db, reply.result.value.sessionId).root).toBe(selected);
      const switchToken = beginVaultSwitch(db); // release completed before browser response
      cancelVaultSwitch(db, switchToken);
    }
    expect(() => assertAiSession(db, "new-1")).toThrow();
  } finally {
    await new Promise<void>((resolve) => proxy.close(() => resolve()));
    await new Promise<void>((resolve) => upstream.close(() => resolve()));
  }
});

it.each(["before-forward", "after-forward"])("revocation %s releases only known-unexecuted admission", async (phase) => {
  const db = path.join(root, "app.db");
  let reachedWorkspace!: () => void;
  const workspacePending = new Promise<void>((resolve) => { reachedWorkspace = resolve; });
  let resumeWorkspace!: () => void;
  const workspaceReady = new Promise<void>((resolve) => { resumeWorkspace = resolve; });
  let reachedUpstream!: () => void;
  const upstreamPending = new Promise<void>((resolve) => { reachedUpstream = resolve; });
  let forwarded = 0;
  const upstream = http.createServer((_req, _res) => { forwarded++; reachedUpstream(); });
  await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", resolve));
  const admission = createVaultAdmission({
    contextUrl: "http://localhost/api/internal/ai-context", secret: "test-only", localVaultWorkspace: true,
    fetchImpl: async (url, init) => POST(new Request(url, init)),
    rpcCall: async () => {
      reachedWorkspace();
      await workspaceReady;
      return { workspace: { workspaceId: "canonical" }, created: false };
    },
  });
  const proxy = createAuthProxy({ upstreamPort: (upstream.address() as { port: number }).port,
    verifySession: async () => true, getLaunchToken: () => undefined, vaultAdmission: admission });
  await new Promise<void>((resolve) => proxy.listen(0, "127.0.0.1", resolve));
  try {
    const outcome = fetch(`http://127.0.0.1:${(proxy.address() as { port: number }).port}/api/session/create`, {
      method: "POST", headers: { cookie: "authjs.session-token=test" },
      body: JSON.stringify({ method: "session/create", payload: { args: { request: {} } } }),
    }).then(() => "response", () => "disconnected");
    await workspacePending;
    expect(() => beginVaultSwitch(db)).toThrow();
    if (phase === "after-forward") {
      resumeWorkspace();
      await upstreamPending;
    }
    proxy.closeAllSockets();
    resumeWorkspace();
    expect(await outcome).toBe("disconnected");
    expect(forwarded).toBe(phase === "before-forward" ? 0 : 1);
    if (phase === "before-forward") {
      const token = beginVaultSwitch(db);
      cancelVaultSwitch(db, token);
    } else {
      expect(() => beginVaultSwitch(db)).toThrow();
    }
  } finally {
    resumeWorkspace();
    proxy.closeAllSockets();
    upstream.closeAllConnections();
    await new Promise<void>((resolve) => proxy.close(() => resolve()));
    await new Promise<void>((resolve) => upstream.close(() => resolve()));
  }
});

it("startup repairs deleted and outdated rules and reports initialization failure", async () => {
  await rm(path.join(root, "CLAUDE.md"));
  await writeFile(path.join(root, "AGENTS.md"), "outdated");
  await initializeCurrentVaultAi();
  expect(await readFile(path.join(root, "CLAUDE.md"), "utf8")).toBe("@AGENTS.md\n");
  expect(await readFile(path.join(root, "AGENTS.md"), "utf8")).toContain("WorkAsis Vault Rules");
  await rm(path.join(root, "AGENTS.md"));
  await mkdir(path.join(root, "AGENTS.md"));
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    await initializeCurrentVaultAi();
    expect(vaultContext(path.join(root, "app.db")).ready).toBe(false);
    expect((await POST(request({ action: "acquire" }))).status).toBe(409);
  } finally { log.mockRestore(); }
});
