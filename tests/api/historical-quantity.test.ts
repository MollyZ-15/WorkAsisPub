import { afterEach, beforeEach, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { POST } from "@/app/api/quantities/route";
import { VaultStore } from "@/lib/vault/store";
import { dailyRel } from "@/lib/vault/daily";

let root: string;
beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "historical-quantity-"));
  process.env.VAULT_PATH = root;
  process.env.DATABASE_PATH = path.join(root, "index.db");
  const store = new VaultStore(root);
  await store.updateText("Personal/habits.json", () => JSON.stringify([{ id: "h_words001", name: "words", quantity: "q_words001", deleted: true }]));
  await store.updateText("Personal/quantities.json", () => JSON.stringify({ quantities: [{ id: "q_words001", name: "words" }] }));
});
afterEach(async () => {
  delete process.env.VAULT_PATH;
  delete process.env.DATABASE_PATH;
  await rm(root, { recursive: true, force: true });
});
it("forwards historical context so absent dates cannot create a quantity", async () => {
  const request = { name: "q_words001", date: "2026-01-10", mode: "replace", value: 2, operationId: "edit", historicalHabitId: "h_words001" };
  const post = (body: unknown) => POST(new Request("http://test/api/quantities", { method: "POST", body: JSON.stringify(body) }));
  expect((await post(request)).status).toBe(409);
  const store = new VaultStore(root);
  expect(await store.readTextIfExists(dailyRel(request.date))).toBeNull();
  await store.createIfMissing(dailyRel(request.date), "---\nhabits: {h_words001: false}\nquantities: {q_words001: 0}\n---\n");
  expect((await post(request)).status).toBe(200);
  expect((await post({ ...request, mode: "add", operationId: "add" })).status).toBe(400);
  expect((await post({ ...request, mode: "supplement", operationId: "supplement" })).status).toBe(400);
});
