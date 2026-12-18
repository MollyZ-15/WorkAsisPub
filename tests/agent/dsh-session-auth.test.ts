import { expect, it } from "vitest";
import { encode } from "next-auth/jwt";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { getAiEpoch, bumpAiEpoch, aiSessionJwt } from "../../lib/settings/ai";
import { createSessionVerifier } from "../../server/dsh-auth-proxy.mjs";

it("persisted epoch revokes real JWTs, including refreshed and same-second tokens", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "ai-revoke-"));
  const db = path.join(dir, "app.db");
  const secret = "test-secret-only";
  const salt = "__Secure-authjs.session-token";
  const verify = createSessionVerifier({ secret, policyUrl: "http://app/policy", internalSecret: "internal",
    fetchImpl: async () => Response.json({ epoch: getAiEpoch(db) }),
  });
  try {
    const previous = { sub: "owner", jti: "legacy-login", aiEpoch: 0 };
    expect(aiSessionJwt(db, previous, false).dshLogin).toBe(previous.jti);
    const claims = aiSessionJwt(db, { sub: "owner" }, true);
    expect(claims.dshLogin).toBeTruthy();
    expect(aiSessionJwt(db, claims, false).dshLogin).toBe(claims.dshLogin);
    expect(aiSessionJwt(db, claims, true).dshLogin).not.toBe(claims.dshLogin);
    const old = await encode({ token: claims, secret, salt });
    expect(await verify(old, salt)).toBe(true);
    expect(bumpAiEpoch(db)).toBe(1);
    expect(await verify(old, salt)).toBe(false);
    const refreshed = await encode({ token: aiSessionJwt(db, claims, false), secret, salt });
    expect(await verify(refreshed, salt)).toBe(false);
    const fresh = await encode({ token: aiSessionJwt(db, { sub: "owner" }, true), secret, salt });
    expect(await verify(fresh, salt)).toBe(true);
    const legacy = await encode({ token: { sub: "owner" }, secret, salt });
    expect(await verify(legacy, salt)).toBe(false);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

it.each([null, {}, { epoch: -1 }, { epoch: "0" }])("denies invalid or unavailable revocation state: %j", async (policy) => {
  const secret = "test-secret-only";
  const salt = "authjs.session-token";
  const token = await encode({ token: { sub: "owner", aiEpoch: 0 }, secret, salt });
  const verify = createSessionVerifier({ secret, policyUrl: "http://app/policy", internalSecret: "internal",
    fetchImpl: async () => { if (policy === null) throw new Error("offline"); return Response.json(policy); },
  });
  expect(await verify(token, salt)).toBe(false);
});

it("does not reset a corrupt persisted epoch to an earlier valid grant", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "ai-revoke-"));
  const file = path.join(dir, "app.db");
  try {
    getAiEpoch(file);
    const db = new Database(file);
    db.prepare("INSERT INTO app_settings VALUES (?, ?)").run("ai.epoch", "1broken");
    db.close();
    expect(() => getAiEpoch(file)).toThrow("Invalid AI revocation epoch");
    expect(() => bumpAiEpoch(file)).toThrow("Invalid AI revocation epoch");
  } finally { await rm(dir, { recursive: true, force: true }); }
});
