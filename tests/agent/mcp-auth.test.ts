import { afterEach, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { McpAuth } from "../../lib/mcp/auth";

const dirs: string[] = [];
function setup() {
  const dir = mkdtempSync(path.join(tmpdir(), "workasis-mcp-"));
  dirs.push(dir);
  const service = new McpAuth(path.join(dir, "app.db"), "https://work.example");
  service.setEnabled(true);
  const client = service.register({
    client_name: "Codex",
    redirect_uris: ["http://localhost:54321/callback"],
  });
  const verifier = "v".repeat(48);
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  return { service, client, verifier, challenge };
}
afterEach(() => {
  for (const dir of dirs.splice(0))
    rmSync(dir, { recursive: true, force: true });
});

it("binds one-use PKCE codes to the client, redirect and MCP resource", () => {
  const { service, client, verifier, challenge } = setup();
  const code = service.authorize(
    client.client_id,
    client.redirect_uris[0],
    challenge,
    ["work:read"],
  );
  expect(() =>
    service.exchange(
      code,
      client.client_id,
      client.redirect_uris[0],
      "bad",
      "https://work.example/mcp",
    ),
  ).toThrow();
  const tokens = service.exchange(
    code,
    client.client_id,
    client.redirect_uris[0],
    verifier,
    "https://work.example/mcp",
  );
  expect(service.verify(tokens.access_token).scopes).toEqual(["work:read"]);
  expect(() =>
    service.exchange(
      code,
      client.client_id,
      client.redirect_uris[0],
      verifier,
      "https://work.example/mcp",
    ),
  ).toThrow();
  expect(() =>
    service.exchange(
      code,
      client.client_id,
      "https://evil.example",
      verifier,
      "https://work.example/mcp",
    ),
  ).toThrow();
});

it("rotates refresh tokens and revokes the grant on reuse", () => {
  const { service, client, verifier, challenge } = setup();
  const tokens = service.exchange(
    service.authorize(client.client_id, client.redirect_uris[0], challenge, [
      "life:read",
      "life:write",
    ]),
    client.client_id,
    client.redirect_uris[0],
    verifier,
    "https://work.example/mcp",
  );
  const next = service.refresh(
    tokens.refresh_token,
    client.client_id,
    "https://work.example/mcp",
  );
  expect(() => service.verify(tokens.access_token)).toThrow();
  expect(service.verify(next.access_token).scopes).toContain("life:write");
  expect(() =>
    service.refresh(
      tokens.refresh_token,
      client.client_id,
      "https://work.example/mcp",
    ),
  ).toThrow();
  expect(() => service.verify(next.access_token)).toThrow();
});

it("revokes grants individually and globally, and refuses disabled access", () => {
  const { service, client, verifier, challenge } = setup();
  const issue = () =>
    service.exchange(
      service.authorize(client.client_id, client.redirect_uris[0], challenge, [
        "life:read",
      ]),
      client.client_id,
      client.redirect_uris[0],
      verifier,
      "https://work.example/mcp",
    );
  const a = issue();
  const b = issue();
  service.revokeGrant(service.verify(a.access_token).id);
  expect(() => service.verify(a.access_token)).toThrow();
  expect(service.verify(b.access_token).domainScopes).toEqual({
    life: ["read"],
  });
  service.setEnabled(false);
  expect(() => service.verify(b.access_token)).toThrow();
  service.setEnabled(true);
  expect(() => service.verify(b.access_token)).toThrow();
});

it("rejects unsafe clients, invalid scopes and resource confusion", () => {
  const { service, client, verifier, challenge } = setup();
  expect(() =>
    service.register({ redirect_uris: ["http://external.example/callback"] }),
  ).toThrow();
  expect(() =>
    service.register({ redirect_uris: ["https://example.com/cb#x"] }),
  ).toThrow();
  expect(() =>
    service.authorize(client.client_id, "https://evil.example/", challenge, [
      "life:read",
    ]),
  ).toThrow();
  expect(() =>
    service.authorize(client.client_id, client.redirect_uris[0], challenge, [
      "all:write",
    ]),
  ).toThrow();
  expect(() =>
    service.authorize(client.client_id, client.redirect_uris[0], challenge, [
      "work:write",
    ]),
  ).toThrow();
  const code = service.authorize(
    client.client_id,
    client.redirect_uris[0],
    challenge,
    ["work:read"],
  );
  expect(() =>
    service.exchange(
      code,
      client.client_id,
      client.redirect_uris[0],
      verifier,
      "https://evil.example/mcp",
    ),
  ).toThrow();
});

it("does not accept an access token under a different resource origin", () => {
  const { service, client, verifier, challenge } = setup();
  const tokens = service.exchange(
    service.authorize(client.client_id, client.redirect_uris[0], challenge, [
      "work:read",
    ]),
    client.client_id,
    client.redirect_uris[0],
    verifier,
    service.resource,
  );
  const other = new McpAuth(service.file, "https://other.example");
  expect(() => other.verify(tokens.access_token)).toThrow();
});
