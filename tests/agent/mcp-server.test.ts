import { afterEach, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { McpAuth } from "../../lib/mcp/auth";
import { handleMcp } from "../../lib/mcp/server";
import {
  beginVaultSwitch,
  finishVaultSwitch,
} from "../../lib/agent/vault-context";
const dirs: string[] = [];
afterEach(async () => {
  vi.unstubAllEnvs();
  for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true });
});
it("exposes the resource challenge and denies foreign browser origins", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "mcp-sdk-"));
  dirs.push(dir);
  const service = new McpAuth(path.join(dir, "app.db"), "https://work.example");
  const response = await handleMcp(
    new Request(service.resource, { method: "POST", body: "{}" }),
    service,
  );
  expect(response.status).toBe(401);
  expect(response.headers.get("www-authenticate")).toContain(
    'resource_metadata="https://work.example/.well-known/oauth-protected-resource/mcp"',
  );
  const foreign = await handleMcp(
    new Request(service.resource, {
      method: "POST",
      headers: { origin: "https://evil.example" },
      body: "{}",
    }),
    service,
  );
  expect(foreign.status).toBe(403);
});
it("initializes, lists authorized tools and reads data using the real MCP SDK client", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "mcp-sdk-"));
  dirs.push(root);
  const file = path.join(root, "app.db");
  vi.stubEnv("APP_DB_PATH", file);
  vi.stubEnv("DATABASE_PATH", path.join(root, "index.db"));
  vi.stubEnv("VAULT_PATH", path.join(root, "vault"));
  finishVaultSwitch(
    file,
    path.join(root, "vault"),
    { ready: true, error: null },
    beginVaultSwitch(file),
  );
  const service = new McpAuth(file, "https://work.example");
  service.setEnabled(true);
  const c = service.register({ redirect_uris: ["https://client.example/cb"] });
  const v = "v".repeat(48),
    challenge = createHash("sha256").update(v).digest("base64url");
  const tokens = service.exchange(
    service.authorize(c.client_id, c.redirect_uris[0], challenge, [
      "work:read",
    ]),
    c.client_id,
    c.redirect_uris[0],
    v,
    service.resource,
  );
  const client = new Client({ name: "test-client", version: "1.0" });
  const transport = new StreamableHTTPClientTransport(
    new URL(service.resource),
    {
      requestInit: {
        headers: { authorization: `Bearer ${tokens.access_token}` },
      },
      fetch: async (input, init) =>
        handleMcp(new Request(input, init), service),
    },
  );
  try {
    await client.connect(transport);
    const list = await client.listTools();
    expect(list.tools.map((t) => t.name)).toContain("read_taskbook");
    expect(list.tools.map((t) => t.name)).not.toContain("write_taskbook");
    expect(list.tools.map((t) => t.name)).not.toContain("read_day");
    const result = await client.callTool({
      name: "read_taskbook",
      arguments: { domain: "work" },
    });
    expect(result.isError).not.toBe(true);
    expect(result.structuredContent).toMatchObject({ plans: [] });
    const forbidden = await client.callTool({
      name: "read_taskbook",
      arguments: { domain: "life" },
    });
    expect(forbidden.isError).toBe(true);
  } finally {
    await client.close();
  }
});
