import { mkdtemp, rm, access } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { BbdcService } from "@/lib/bbdc/service";
import { VaultStore } from "@/lib/vault/store";
import { deleteHabitDef, upsertHabitDef } from "@/lib/habits/definitions";
import { upsertQuantityDef } from "@/lib/quantities/definitions";
import { dailyRel } from "@/lib/vault/daily";
import { parseFrontmatter } from "@/lib/vault/frontmatter";
import { listIntegrations } from "@/lib/settings/integrations";
import Database from "better-sqlite3";
vi.mock("server-only", () => ({}));

let root: string, service: BbdcService, store: VaultStore, now: Date;
let payload: unknown;
let calls: number;
let englishId: string, wordsId: string;
it("pauses when deletion occurs midbatch, keeping earlier commits and rejecting new dates", async () => {
  await setup();
  now = new Date("2026-09-12T12:00:00Z");
  payload = { authenticated: true, accountId: "a", records: [
    { date: "2026-09-11", learned: 5, reviewed: 0 },
    { date: "2026-09-12", learned: 7, reviewed: 0 },
  ] };
  const update = VaultStore.prototype.updateTextAsync;
  const spy = vi.spyOn(VaultStore.prototype, "updateTextAsync").mockImplementation(async function (this: VaultStore, rel, transform, options) {
    const result = await update.call(this, rel, transform, options);
    if (rel === dailyRel("2026-09-11")) await deleteHabitDef(store, englishId);
    return result;
  });
  try {
    expect(await service.sync()).toMatchObject({ paused: true, failure: "habit_unavailable" });
  } finally { spy.mockRestore(); }
  expect(parseFrontmatter(await store.readFile(dailyRel("2026-09-11"))).data.quantities).toEqual({ [wordsId]: 5 });
  expect(await store.readTextIfExists(dailyRel("2026-09-12"))).toBeNull();
});
it("rejects deleted bindings and pauses sync with rebind feedback while retaining history", async () => {
  await setup();
  const before = await store.readFile(dailyRel("2026-09-10"));
  await deleteHabitDef(store, englishId);
  await expect(service.bind({ habit: englishId, quantity: wordsId })).rejects.toMatchObject({ code: "habit_unavailable" });
  now = new Date("2026-09-11T12:00:00Z");
  payload = { authenticated: true, accountId: "a", records: [{ date: "2026-09-11", learned: 5, reviewed: 0 }] };
  const status = await service.sync();
  expect(status).toMatchObject({ paused: true, failure: "habit_unavailable", binding: { habit: englishId, quantity: wordsId } });
  expect(status.message).toMatch(/删除.*重新/);
  expect(await store.readFile(dailyRel("2026-09-10"))).toBe(before);
  expect(await store.readTextIfExists(dailyRel("2026-09-11"))).toBeNull();
  const next = await upsertHabitDef(store, { name: "English" });
  expect(await service.bind({ habit: next.id, quantity: wordsId })).toMatchObject({ paused: false, failure: null, requiresConfirmation: false });
});
it("saves explicit binding before connection without network or Daily writes", async () => {
  const study = await upsertHabitDef(store, { name: "Study" });
  const vocab = await upsertQuantityDef(store, { name: "Vocabulary" });
  await service.bind({ habit: study.id, quantity: vocab.id });
  expect(service.status()).toMatchObject({ binding: { habit: study.id, quantity: vocab.id }, upstreamVerified: false });
  expect(calls).toBe(0);
  expect(await store.listFiles("Daily")).toEqual([]);
  await expect(service.bind({ habit: "h_missing1", quantity: vocab.id })).rejects.toThrow();
  await expect(service.bind({ habit: study.id, quantity: "__proto__" })).rejects.toThrow();
});
it("does not invent a quantity when nothing is bound", () => {
  expect(service.status()).toMatchObject({ habit: null, quantity: null });
});
it("rejects display names as binding targets", async () => {
  await upsertHabitDef(store, { name: "Study" });
  await upsertQuantityDef(store, { name: "Vocabulary" });
  await expect(service.bind({ habit: "Study", quantity: "Vocabulary" })).rejects.toMatchObject({ code: "invalid_binding" });
});
it("rebinds verified accounts without authentication or rewriting history", async () => {
  await setup();
  const study = await upsertHabitDef(store, { name: "Study" });
  const vocab = await upsertQuantityDef(store, { name: "Vocabulary" });
  const before = await store.readFile(dailyRel("2026-09-10"));
  await service.bind({ habit: study.id, quantity: vocab.id });
  expect(calls).toBe(1);
  expect(service.status()).toMatchObject({ requiresConfirmation: false, binding: { habit: study.id, quantity: vocab.id, effectiveFrom: "2026-09-11" } });
  expect(await store.readFile(dailyRel("2026-09-10"))).toBe(before);
  now = new Date("2026-09-11T12:00:00Z");
  payload = { authenticated: true, accountId: "a", records: [{ date: "2026-09-10", learned: 90, reviewed: 0 }, { date: "2026-09-11", learned: 5, reviewed: 0 }] };
  await service.sync();
  expect(await store.readFile(dailyRel("2026-09-10"))).toBe(before);
  expect(parseFrontmatter(await store.readFile(dailyRel("2026-09-11"))).data.quantities).toEqual({ [vocab.id]: 5 });
});
it("reconfirmation preserves the next-day rebind boundary and leaves old history byte-identical", async () => {
  await setup();
  const study = await upsertHabitDef(store, { name: "Study" });
  const vocab = await upsertQuantityDef(store, { name: "Vocabulary" });
  const before = await store.readFile(dailyRel("2026-09-10"));
  await service.bind({ habit: study.id, quantity: vocab.id });
  let preview = await service.diagnose();
  await service.confirm({ token: preview.token!, habit: study.id, quantity: vocab.id });
  expect(await store.readFile(dailyRel("2026-09-10"))).toBe(before);
  expect(service.status().binding).toEqual({ habit: study.id, quantity: vocab.id, effectiveFrom: "2026-09-11" });
  now = new Date("2026-09-11T12:00:00Z");
  payload = { authenticated: true, accountId: "a", records: [{ date: "2026-09-10", learned: 90, reviewed: 0 }, { date: "2026-09-11", learned: 5, reviewed: 0 }] };
  preview = await service.diagnose();
  await service.confirm({ token: preview.token!, habit: study.id, quantity: vocab.id, since: "2026-08-01" });
  expect(await store.readFile(dailyRel("2026-09-10"))).toBe(before);
  expect(parseFrontmatter(await store.readFile(dailyRel("2026-09-11"))).data.quantities).toEqual({ [vocab.id]: 5 });
});
it("rejects conflicting mappings in same-account confirmation before writing state or history", async () => {
  await setup();
  const study = await upsertHabitDef(store, { name: "Study" });
  const vocab = await upsertQuantityDef(store, { name: "Vocabulary" });
  const before = await store.readFile(dailyRel("2026-09-10"));
  const binding = service.status().binding;
  const preview = await service.diagnose();
  for (const mapping of [{ habit: study.id, quantity: wordsId }, { habit: englishId, quantity: vocab.id }]) {
    await expect(service.confirm({ token: preview.token!, ...mapping })).rejects.toThrow();
    expect(service.status().binding).toEqual(binding);
    expect(await store.readFile(dailyRel("2026-09-10"))).toBe(before);
  }
});
it("allows a genuinely different account to explicitly confirm its initial range and mapping", async () => {
  await setup();
  const study = await upsertHabitDef(store, { name: "Study" });
  const vocab = await upsertQuantityDef(store, { name: "Vocabulary" });
  await service.bind({ habit: study.id, quantity: vocab.id });
  payload = { authenticated: true, accountId: "b", records: [{ date: "2026-09-10", learned: 7, reviewed: 0 }] };
  const preview = await service.diagnose();
  await service.confirm({ token: preview.token!, habit: study.id, quantity: vocab.id, since: "2026-09-10" });
  expect(service.status().binding?.effectiveFrom).toBe("2026-09-10");
  expect(parseFrontmatter(await store.readFile(dailyRel("2026-09-10"))).data.quantities).toMatchObject({ [vocab.id]: 7 });
});
it("allows the same account to explicitly confirm a different vault without touching the old vault", async () => {
  await setup();
  const before = await store.readFile(dailyRel("2026-09-10"));
  const otherRoot = path.join(root, "other");
  const otherStore = new VaultStore(otherRoot);
  const otherStudy = await upsertHabitDef(otherStore, { name: "Study" });
  const otherVocab = await upsertQuantityDef(otherStore, { name: "Vocabulary" });
  const other = new BbdcService(path.join(root, "app.db"), otherRoot, path.join(root, "other-stats.db"), async () => Response.json(payload), () => now);
  const preview = await other.diagnose();
  await other.confirm({ token: preview.token!, habit: otherStudy.id, quantity: otherVocab.id, since: "2026-09-10" });
  expect(other.status().requiresConfirmation).toBe(false);
  expect(parseFrontmatter(await otherStore.readFile(dailyRel("2026-09-10"))).data.quantities).toEqual({ [otherVocab.id]: 10 });
  expect(await store.readFile(dailyRel("2026-09-10"))).toBe(before);
});
beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "bbdc-service-"));
  now = new Date("2026-09-10T12:00:00Z"); calls = 0;
  payload = { authenticated: true, accountId: "a", records: [{ date: "2026-09-10", learned: 10, reviewed: 3 }, { date: "2026-08-01", learned: 40, reviewed: 0 }] };
  vi.stubEnv("BBDC_GATEWAY_URL", "https://adapter.example/records");
  service = new BbdcService(path.join(root, "app.db"), path.join(root, "vault"), path.join(root, "stats.db"), async () => { calls++; return Response.json(payload); }, () => now);
  store = new VaultStore(path.join(root, "vault"));
});
afterEach(async () => { vi.unstubAllEnvs(); await rm(root, { recursive: true, force: true }); });
async function setup() {
  const english = await upsertHabitDef(store, { name: "English" });
  const words = await upsertQuantityDef(store, { name: "单词" });
  englishId = english.id; wordsId = words.id;
  await service.configure("fake-cookie");
  const preview = await service.diagnose();
  await service.confirm({ token: preview.token!, habit: english.id, quantity: words.id });
}
it("status neither creates a database nor fetches; diagnosis never writes business data", async () => {
  expect(service.status().configured).toBe(false);
  await expect(access(path.join(root, "app.db"))).rejects.toThrow();
  expect(calls).toBe(0);
  await service.configure("fake-cookie");
  const preview = await service.diagnose();
  expect(preview).toMatchObject({ success: true, count: 2, from: "2026-08-01", to: "2026-09-10" });
  expect(await store.listFiles("Daily")).toEqual([]);
  expect(JSON.stringify(service.status())).not.toContain("fake-cookie");
});
it("shows successful read-only diagnosis as pending confirmation, not an error", async () => {
  vi.stubEnv("VAULT_PATH", path.join(root, "vault"));
  await service.configure("fake-cookie");
  expect((await service.diagnose()).success).toBe(true);
  expect(service.status()).toMatchObject({ failure: null, requiresConfirmation: true, paused: true, lastSuccessAt: null });
  expect(listIntegrations(path.join(root, "app.db")).find(card => card.source === "bbdc")?.state).toBe("pending");
  expect(await store.listFiles("Daily")).toEqual([]);
});
it("shows a paused confirmed connection separately from errors", async () => {
  vi.stubEnv("VAULT_PATH", path.join(root, "vault"));
  await setup();
  await service.configure("fake-cookie");
  expect(service.status()).toMatchObject({ requiresConfirmation: false, paused: true, failure: null });
  expect(listIntegrations(path.join(root, "app.db")).find(card => card.source === "bbdc")?.state).toBe("paused");
});
it("does not call an otherwise ready connection successful before its first sync", async () => {
  vi.stubEnv("VAULT_PATH", path.join(root, "vault"));
  await setup();
  const db = new Database(path.join(root, "app.db"));
  try { db.exec("UPDATE bbdc_connection SET data = json_remove(data, '$.lastSuccessAt') WHERE id=1"); }
  finally { db.close(); }
  expect(listIntegrations(path.join(root, "app.db")).find(card => card.source === "bbdc")).toMatchObject({ state: "idle", lastSyncAt: null });
});
it("keeps a diagnostic error visible even when confirmation is also required", async () => {
  vi.stubEnv("VAULT_PATH", path.join(root, "vault"));
  await service.configure("fake-cookie");
  payload = {};
  const result = await service.diagnose();
  expect(result.success).toBe(false);
  expect(service.status()).toMatchObject({ requiresConfirmation: true, message: result.error });
  expect(listIntegrations(path.join(root, "app.db")).find(card => card.source === "bbdc")).toMatchObject({ state: "error", message: result.error });
});
it("keeps the failure reason visible when a binding is saved over a failed connection", async () => {
  vi.stubEnv("VAULT_PATH", path.join(root, "vault"));
  await service.configure("fake-cookie");
  payload = {};
  const failed = await service.diagnose();
  expect(failed.success).toBe(false);
  const study = await upsertHabitDef(store, { name: "Study" });
  const vocab = await upsertQuantityDef(store, { name: "Vocabulary" });
  await service.bind({ habit: study.id, quantity: vocab.id });
  expect(service.status()).toMatchObject({ failure: "response", message: failed.error });
  expect(listIntegrations(path.join(root, "app.db")).find(card => card.source === "bbdc")).toMatchObject({ state: "error", message: failed.error });
});
it.each(["sync", "confirm"] as const)("read-only diagnosis preserves a real %s write failure until a successful write", async action => {
  vi.stubEnv("VAULT_PATH", path.join(root, "vault"));
  await setup();
  const before = await store.readFile(dailyRel("2026-09-10"));
  const lastSuccessAt = service.status().lastSuccessAt;
  now = new Date(now.getTime() + 1800_000);
  const preview = await service.diagnose();
  const write = vi.spyOn(VaultStore.prototype, "updateTextAsync").mockRejectedValue(new Error("fixture write failure"));
  try {
    if (action === "sync") await service.sync();
    else await expect(service.confirm({ token: preview.token!, habit: englishId, quantity: wordsId })).rejects.toThrow();
  } finally { write.mockRestore(); }
  const failed = service.status();
  expect(failed.failure).toBe("service");
  now = new Date(now.getTime() + 120_000);
  expect((await service.diagnose()).success).toBe(true);
  expect(service.status()).toMatchObject({ failure: "service", message: failed.message, lastSuccessAt, nextAttemptAt: failed.nextAttemptAt });
  expect(listIntegrations(path.join(root, "app.db")).find(card => card.source === "bbdc")?.state).toBe("error");
  expect(await store.readFile(dailyRel("2026-09-10"))).toBe(before);
  await service.sync();
  expect(service.status().failure).toBeNull();
  expect(listIntegrations(path.join(root, "app.db")).find(card => card.source === "bbdc")?.state).toBe("ok");
});
it("a successful first diagnosis clears a previous diagnostic failure", async () => {
  await service.configure("fake-cookie");
  const valid = payload;
  payload = {};
  expect((await service.diagnose()).success).toBe(false);
  payload = valid;
  now = new Date(now.getTime() + 120_000);
  expect((await service.diagnose()).success).toBe(true);
  expect(service.status()).toMatchObject({ failure: null, requiresConfirmation: true, lastSuccessAt: null });
});
it("requires explicit habit and imports only the default recent visible window, idempotently", async () => {
  await setup();
  expect(await store.listFiles("Daily")).toEqual([dailyRel("2026-09-10")]);
  now = new Date(now.getTime() + 1800_000);
  await service.sync();
  expect(parseFrontmatter(await store.readFile(dailyRel("2026-09-10"))).data.quantities).toEqual({ [wordsId]: 10 });
  expect(service.status().lastSuccessAt).toBe(now.toISOString());
  expect(service.status()).toMatchObject({ verification: "gateway-asserted", upstreamVerified: false });
});
it("disconnect cannot be restored by env and keeps history", async () => {
  await setup(); await service.disconnect(); vi.stubEnv("BBDC_COOKIE", "env-cookie");
  now = new Date(now.getTime() + 1800_000); const before = calls;
  await service.sync();
  expect(calls).toBe(before); expect(service.status().configured).toBe(false);
  expect(await store.listFiles("Daily")).toHaveLength(1);
});
it("pauses on vault changes and account changes before writing", async () => {
  await setup();
  const other = new BbdcService(path.join(root, "app.db"), path.join(root, "other"), path.join(root, "stats.db"));
  expect(other.status().requiresConfirmation).toBe(true);
  now = new Date(now.getTime() + 1800_000);
  payload = { authenticated: true, accountId: "b", records: [{ date: "2026-09-10", learned: 99, reviewed: 0 }] };
  await service.sync();
  expect(service.status().requiresConfirmation).toBe(true);
  expect(parseFrontmatter(await store.readFile(dailyRel("2026-09-10"))).data.quantities).toEqual({ [wordsId]: 10 });
});
it("credential replacement invalidates previews; verified same account resumes without new import", async () => {
  await setup(); await service.configure("replacement");
  expect(service.status().requiresConfirmation).toBe(true);
  await service.diagnose();
  expect(service.status().requiresConfirmation).toBe(false);
  expect(await store.listFiles("Daily")).toHaveLength(1);
});
it("manual sync shares backoff; auth failure pauses", async () => {
  await setup();
  await service.sync(); expect(calls).toBe(1);
  now = new Date(now.getTime() + 1800_000);
  payload = { error: "private" };
  await service.sync(); expect(service.status().failure).toBe("response");
  const before = calls; await service.sync(); expect(calls).toBe(before);
  const auth = new BbdcService(path.join(root, "app.db"), path.join(root, "vault"), path.join(root, "stats.db"), async () => new Response("secret", { status: 401 }), () => new Date(now.getTime() + 3600_000));
  await auth.sync(); expect(auth.status().paused).toBe(true);
  expect(auth.status().failure).toBe("auth");
});
it("changed gateway requires re-verification before credentials are sent", async () => {
  await setup(); vi.stubEnv("BBDC_GATEWAY_URL", "https://different.example/records");
  now = new Date(now.getTime() + 1800_000);
  await service.sync();
  expect(calls).toBe(1);
  expect(service.status().requiresConfirmation).toBe(true);
});
it("unknown identity requires explicit ownership and stale previews are rejected", async () => {
  payload = { authenticated: true, accountId: null, records: [] };
  const english = await upsertHabitDef(store, { name: "English" });
  const words = await upsertQuantityDef(store, { name: "单词" });
  await service.configure("fake"); const preview = await service.diagnose();
  await expect(service.confirm({ token: preview.token!, habit: english.id, quantity: words.id })).rejects.toThrow();
  await service.confirm({ token: preview.token!, habit: english.id, quantity: words.id, owner: "my-account" });
  await service.configure("replacement");
  await expect(service.confirm({ token: preview.token!, habit: english.id, quantity: words.id, owner: "my-account" })).rejects.toThrow();
});
it("serializes diagnostic, configuration and manual synchronization", async () => {
  let release!: (response: Response) => void;
  const blocking = new BbdcService(path.join(root, "app.db"), path.join(root, "vault"), path.join(root, "stats.db"), () => new Promise(resolve => { release = resolve; }), () => now);
  await blocking.configure("fake");
  const pending = blocking.diagnose();
  await expect(service.configure("replacement")).rejects.toThrow();
  await expect(service.sync()).rejects.toThrow();
  release(Response.json(payload)); await pending;
  expect(service.status().running).toBe(false);
});
it("missing dates do not zero history; explicit zero updates the indexed quantity", async () => {
  await setup();
  now = new Date(now.getTime() + 1800_000);
  payload = { authenticated: true, accountId: "a", records: [] };
  await service.sync();
  expect(parseFrontmatter(await store.readFile(dailyRel("2026-09-10"))).data.quantities).toEqual({ [wordsId]: 10 });
  now = new Date(now.getTime() + 1800_000);
  payload = { authenticated: true, accountId: "a", records: [{ date: "2026-09-10", learned: 0, reviewed: 0 }] };
  await service.sync();
  const data = parseFrontmatter(await store.readFile(dailyRel("2026-09-10"))).data;
  expect(data.quantities).toEqual({ [wordsId]: 0 }); expect(data.habits).toEqual({ [englishId]: false });
});
