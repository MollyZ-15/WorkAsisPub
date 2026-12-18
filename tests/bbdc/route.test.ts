import { mkdtemp, rm, access } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { GET, POST } from "@/app/api/bbdc/route";
import { VaultStore } from "@/lib/vault/store";
import { deleteHabitDef, upsertHabitDef } from "@/lib/habits/definitions";
import { upsertQuantityDef } from "@/lib/quantities/definitions";
let root: string;
it("excludes retained deleted habits from binding choices", async () => {
  const store = new VaultStore(path.join(root, "vault"));
  const habit = await upsertHabitDef(store, { name: "Deleted" });
  await deleteHabitDef(store, habit.id);
  expect(await (await GET()).json()).toMatchObject({ habits: [] });
});
it("bind API returns safe channel state and rejects invalid/archived targets", async () => {
  const store = new VaultStore(path.join(root, "vault"));
  const study = await upsertHabitDef(store, { name: "Study" });
  const old = await upsertHabitDef(store, { name: "Old", archived: true });
  const words = await upsertQuantityDef(store, { name: "words" });
  const retired = await upsertQuantityDef(store, { name: "retired", archived: true });
  const bind = (habit: string, quantity: string) => POST(new Request("http://localhost/api/bbdc", { method: "POST", headers: { origin: "http://localhost" }, body: JSON.stringify({ action: "bind", habit, quantity }) }));
  expect((await bind(study.id, "")).status).toBe(400);
  expect((await bind("Study", "words")).status).toBe(400);
  expect((await bind(old.id, words.id)).status).toBe(409);
  const response = await bind(study.id, words.id);
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ channel: "bbdc", upstreamVerified: false, binding: { habit: study.id, quantity: words.id } });
  const state = await (await GET()).json();
  expect(state).toMatchObject({ habits: [{ id: study.id, name: "Study" }], quantities: [{ id: words.id, name: "words" }], binding: { habit: study.id, quantity: words.id } });
  expect(state.quantities).not.toContainEqual({ id: retired.id, name: "retired" });
  expect(await store.listFiles("Daily")).toEqual([]);
});
it("confirm requires an explicit quantity", async () => {
  const res = await POST(new Request("http://localhost/api/bbdc", { method: "POST", headers: { origin: "http://localhost" }, body: JSON.stringify({ action: "confirm", token: "t", habit: "h_abcdefgh" }) }));
  expect(res.status).toBe(400);
  expect(await res.json()).toMatchObject({ code: "invalid_binding" });
});
beforeEach(async () => {
  vi.stubEnv("AUTH_URL", "");
  root = await mkdtemp(path.join(os.tmpdir(), "bbdc-route-"));
  vi.stubEnv("APP_DB_PATH", path.join(root, "app.db"));
  vi.stubEnv("DATABASE_PATH", path.join(root, "stats.db"));
  vi.stubEnv("VAULT_PATH", path.join(root, "vault"));
});
it("accepts the configured public origin behind a proxy without trusting forwarded headers", async () => {
  vi.stubEnv("AUTH_URL", "https://101.34.55.246:8443");
  const request = (origin: string, site = "same-origin") => new Request("http://0.0.0.0:3000/api/bbdc", {
    method: "POST", headers: { origin, "sec-fetch-site": site, "x-forwarded-host": new URL(origin).host, "x-forwarded-proto": "https" }, body: "{",
  });
  expect((await POST(request("https://101.34.55.246:8443"))).status).toBe(400);
  for (const origin of ["https://evil.example", "http://0.0.0.0:3000", "https://101.34.55.246:8444", "http://101.34.55.246:8443"]) {
    expect((await POST(request(origin))).status).toBe(403);
  }
  expect((await POST(request("https://101.34.55.246:8443", "cross-site"))).status).toBe(403);
  for (const invalid of ["not-a-url", "file:///tmp/app"]) {
    vi.stubEnv("AUTH_URL", invalid);
    expect((await POST(request("https://101.34.55.246:8443"))).status).toBe(403);
  }
  await expect(access(path.join(root, "app.db"))).rejects.toThrow();
});
afterEach(async () => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); await rm(root, { recursive: true, force: true }); });
it("GET is no-store and does not create application data", async () => {
  const res = await GET();
  expect(res.headers.get("cache-control")).toContain("no-store");
  expect(await res.json()).toMatchObject({ configured: false });
  await expect(access(path.join(root, "app.db"))).rejects.toThrow();
});
it("rejects missing or foreign origin before any state writes", async () => {
  for (const origin of [null, "https://evil.example"]) {
    const res = await POST(new Request("http://localhost/api/bbdc", { method: "POST", headers: origin ? { origin } : {}, body: JSON.stringify({ action: "configure", cookie: "secret" }) }));
    expect(res.status).toBe(403);
  }
  await expect(access(path.join(root, "app.db"))).rejects.toThrow();
});
it("rejects malformed input and never echoes a saved credential", async () => {
  const request = (body: string) => new Request("http://localhost/api/bbdc", { method: "POST", headers: { origin: "http://localhost" }, body });
  expect((await POST(request("{"))).status).toBe(400);
  expect((await POST(request(JSON.stringify({ action: "configure", userId: "12&bad" })))).status).toBe(400);
  const res = await POST(request(JSON.stringify({ action: "configure", userId: "12345678" })));
  expect(res.status).toBe(200);
  expect(await res.text()).not.toContain("12345678");
  expect(await (await GET()).text()).not.toContain("12345678");
});
it("returns a failed sync as an error rather than HTTP success", async () => {
  const { bbdcService } = await import("@/lib/bbdc/runtime");
  const store = new VaultStore(path.join(root, "vault"));
  await upsertHabitDef(store, { name: "Study" });
  let fail = false;
  vi.stubGlobal("fetch", async (input: unknown) => fail ? new Response("private", { status: 503 }) : Response.json({ result_code: 200, data_body: { learnList: String(input).includes("?sid=") ? [{ date: "2026-09-10", learnNum: 2, reviewNum: 1 }] : [] } }));
  const service = bbdcService();
  await service.configureUserId("12345678");
  await service.diagnose();
  // Diagnosis leaves the connector paused; no import is required to exercise failure reporting.
  fail = true;
  await service.diagnose();
  const response = await POST(new Request("http://localhost/api/bbdc", { method: "POST", headers: { origin: "http://localhost" }, body: JSON.stringify({ action: "sync" }) }));
  expect(response.status).toBe(502);
  expect(await response.text()).not.toContain("private");
});
