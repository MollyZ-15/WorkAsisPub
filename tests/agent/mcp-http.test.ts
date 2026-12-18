import { afterEach, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { McpAuth } from "../../lib/mcp/auth";
import { oauthHandler } from "../../lib/mcp/http";
const dirs: string[] = [];
afterEach(() => {
  vi.useRealTimers();
  for (const dir of dirs.splice(0))
    rmSync(dir, { recursive: true, force: true });
});
function setup() {
  const dir = mkdtempSync(path.join(tmpdir(), "mcp-http-"));
  dirs.push(dir);
  const service = new McpAuth(path.join(dir, "app.db"), "https://work.example");
  service.setEnabled(true);
  const client = service.register({
    client_name: "<script>bad</script>",
    redirect_uris: ["https://client.example/callback"],
  });
  const verifier = "v".repeat(48);
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  return { service, client, verifier, challenge };
}
it("requires owner login and explicit CSRF-protected consent without reflecting client HTML", async () => {
  const { service, client, challenge } = setup();
  const url = new URL("https://work.example/oauth/authorize");
  url.search = new URLSearchParams({
    response_type: "code",
    client_id: client.client_id,
    redirect_uri: client.redirect_uris[0],
    code_challenge: challenge,
    code_challenge_method: "S256",
    resource: service.resource,
    scope: "work:read work:write",
    state: "hello",
  }).toString();
  expect(
    (
      await oauthHandler(new Request(url), "authorize", false, service)
    ).headers.get("location"),
  ).toContain("/login?callbackUrl=");
  const page = await oauthHandler(new Request(url), "authorize", true, service);
  const cookie = page.headers.get("set-cookie")!.split(";")[0];
  const nonce = cookie.split("=")[1];
  const html = await page.text();
  expect(html).toContain("&lt;script&gt;bad&lt;/script&gt;");
  expect(html).not.toContain("<script>bad");
  expect(html).toContain('value="work:write" >');
  const form = new URLSearchParams({
    nonce,
    decision: "allow",
    scope: "work:read",
  });
  const denied = await oauthHandler(
    new Request(url, {
      method: "POST",
      headers: { cookie, origin: "https://evil.example" },
      body: form,
    }),
    "authorize",
    true,
    service,
  );
  expect(denied.status).toBe(403);
  const allowed = await oauthHandler(
    new Request(url, {
      method: "POST",
      headers: { cookie, origin: service.origin },
      body: form,
    }),
    "authorize",
    true,
    service,
  );
  expect(allowed.status).toBe(303);
  const target = new URL(allowed.headers.get("location")!);
  expect(target.origin).toBe("https://client.example");
  expect(target.searchParams.get("state")).toBe("hello");
  expect(target.searchParams.get("code")).toBeTruthy();
  expect(
    (
      await oauthHandler(
        new Request(url, {
          method: "POST",
          headers: { cookie, origin: service.origin },
          body: form,
        }),
        "authorize",
        true,
        service,
      )
    ).status,
  ).toBe(400);
});
it("expires codes and access tokens and never sends token responses to shared caches", async () => {
  const { service, client, verifier, challenge } = setup();
  vi.useFakeTimers();
  const issue = () =>
    service.authorize(client.client_id, client.redirect_uris[0], challenge, [
      "work:read",
    ]);
  const old = issue();
  vi.advanceTimersByTime(121000);
  expect(() =>
    service.exchange(
      old,
      client.client_id,
      client.redirect_uris[0],
      verifier,
      service.resource,
    ),
  ).toThrow();
  const response = await oauthHandler(
    new Request("https://work.example/oauth/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code: issue(),
        client_id: client.client_id,
        redirect_uri: client.redirect_uris[0],
        code_verifier: verifier,
        resource: service.resource,
      }),
    }),
    "token",
    false,
    service,
  );
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("no-store");
  const tokens = await response.json();
  vi.advanceTimersByTime(601000);
  expect(() => service.verify(tokens.access_token)).toThrow();
});

it("keeps owner controls usable after a historical revoked client's registration ages", async () => {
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
  service.revokeGrant(service.verify(tokens.access_token).id);
  service.transaction((db) =>
    db
      .prepare("UPDATE mcp_clients SET created=0 WHERE id=?")
      .run(client.client_id),
  );
  service.register({ redirect_uris: ["https://other.example/cb"] });
  const response = await oauthHandler(
    new Request("https://work.example/oauth/manage"),
    "manage",
    true,
    service,
  );
  expect(response.status).toBe(200);
  expect(await response.text()).toContain("紧急停用全部 AI");
});
