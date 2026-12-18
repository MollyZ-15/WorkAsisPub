import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as bbdc } from "@/app/api/bbdc/route";
import { POST as caldav } from "@/app/api/caldav/route";
import { POST as events } from "@/app/api/events/route";
import { POST as travel } from "@/app/api/travel/route";
import { POST as weread } from "@/app/api/weread/route";
import { POST as wereadImport } from "@/app/api/weread/import/route";
import { POST as wereadKey } from "@/app/api/settings/integrations/weread/api-key/route";

vi.mock("@/auth", () => ({ auth: async () => ({ user: { id: "owner" } }) }));
vi.mock("server-only", () => ({}));

const publicOrigin = "https://101.34.55.246:8443";
const internalOrigin = "http://0.0.0.0:3000";
let root: string;
beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "same-origin-"));
  vi.stubEnv("AUTH_URL", publicOrigin);
  vi.stubEnv("APP_DB_PATH", path.join(root, "app.db"));
  vi.stubEnv("DATABASE_PATH", path.join(root, "stats.db"));
  vi.stubEnv("VAULT_PATH", path.join(root, "vault"));
  vi.stubEnv("WEREAD_COOKIE", "");
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

describe.each([
  { name: "bbdc", post: bbdc, missing: 403, accepted: 400 },
  { name: "caldav", post: caldav, missing: 403, accepted: 400 },
  { name: "events", post: events, missing: 403, accepted: 400 },
  { name: "travel", post: travel, missing: 403, accepted: 400 },
  { name: "weread", post: weread, missing: 200, accepted: 200 },
  { name: "weread/import", post: wereadImport, missing: 400, accepted: 400 },
  { name: "weread/api-key", post: wereadKey, missing: 400, accepted: 400 },
])("$name origin validation", ({ post, missing, accepted }) => {
  const request = (origin?: string, headers: Record<string, string> = {}) => new Request(`${internalOrigin}/api`, {
    method: "POST", headers: { ...(origin === undefined ? {} : { origin }), ...headers }, body: "{",
  });

  it("accepts the public origin behind TLS termination", async () => {
    expect((await post(request(publicOrigin))).status).toBe(accepted);
  });
  it("uses only the origin of AUTH_URL, including its non-default port", async () => {
    vi.stubEnv("AUTH_URL", `${publicOrigin}/api/auth`);
    expect((await post(request(publicOrigin))).status).toBe(accepted);
  });
  it("rejects foreign, internal, malformed, null, wrong-port and wrong-scheme origins", async () => {
    for (const origin of ["https://evil.example", internalOrigin, "not-a-url", "null", `${publicOrigin}/`, "https://101.34.55.246:8444", "http://101.34.55.246:8443"]) {
      expect((await post(request(origin))).status, origin).toBe(403);
    }
  });
  it("rejects explicit cross-site requests even with a matching or missing Origin", async () => {
    for (const origin of [publicOrigin, undefined]) {
      expect((await post(request(origin, { "sec-fetch-site": "cross-site" }))).status).toBe(403);
    }
  });
  it("preserves the missing-Origin policy", async () => {
    expect((await post(request())).status).toBe(missing);
  });
  it("fails closed for invalid configuration even when Origin is missing", async () => {
    for (const config of ["not-a-url", "file:///tmp/app", "ftp://example.com", "null", " "]) {
      vi.stubEnv("AUTH_URL", config);
      for (const origin of [publicOrigin, internalOrigin, undefined]) {
        expect((await post(request(origin))).status, config).toBe(403);
      }
    }
  });
  it.each([undefined, ""])("falls back to request.url when AUTH_URL is %s", async config => {
    vi.stubEnv("AUTH_URL", config);
    expect((await post(request(internalOrigin))).status).toBe(accepted);
    expect((await post(request(publicOrigin))).status).toBe(403);
  });
  it("never trusts Host or forwarded headers with or without AUTH_URL", async () => {
    const headers = { host: "evil.example", "x-forwarded-host": "evil.example", "x-forwarded-proto": "https", forwarded: "host=evil.example;proto=https" };
    expect((await post(request(publicOrigin, headers))).status).toBe(accepted);
    expect((await post(request("https://evil.example", headers))).status).toBe(403);
    vi.stubEnv("AUTH_URL", "");
    expect((await post(request(internalOrigin, headers))).status).toBe(accepted);
    expect((await post(request("https://evil.example", headers))).status).toBe(403);
  });
});
