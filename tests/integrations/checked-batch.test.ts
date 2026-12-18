import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { VaultStore } from "@/lib/vault/store";
import { publishIntegrationBatch, recoverIntegrationBatch, assertIntegrationBatchReadable } from "@/lib/integrations/checked-batch";

let root: string, store: VaultStore;
beforeEach(async () => { root = await mkdtemp(path.join(tmpdir(), "integration-batch-")); store = new VaultStore(root); });
afterEach(async () => { vi.restoreAllMocks(); await rm(root, { recursive: true, force: true }); });
it("resumes interrupted publication without overwriting an external edit", async () => {
  await store.updateText("Personal/a.json", () => "old-a");
  await store.updateText("Personal/b.json", () => "old-b");
  const write = store.updateText.bind(store);
  vi.spyOn(store, "updateText").mockImplementation(async (rel, fn, options) => {
    if (rel === "Personal/b.json") throw new Error("disk failure");
    return write(rel, fn, options);
  });
  await expect(publishIntegrationBatch(store, [
    { rel: "Personal/a.json", before: "old-a", after: "new-a" },
    { rel: "Personal/b.json", before: "old-b", after: "new-b" },
  ], randomUUID())).rejects.toThrow("disk failure");
  vi.restoreAllMocks();
  await expect(assertIntegrationBatchReadable(store, ["Personal/a.json"])).rejects.toThrow(/pending/i);
  await store.updateText("Personal/b.json", () => "user-edit");
  await expect(recoverIntegrationBatch(store)).rejects.toThrow(/conflict/i);
  expect(await store.readFile("Personal/b.json")).toBe("user-edit");
  await store.updateText("Personal/b.json", () => "old-b");
  await recoverIntegrationBatch(store);
  expect(await store.readFile("Personal/b.json")).toBe("new-b");
});
it("distinguishes absent and empty preimages", async () => {
  await store.updateText("Personal/empty.json", () => "");
  await expect(publishIntegrationBatch(store, [{ rel: "Personal/empty.json", before: null, after: "new" }], randomUUID())).rejects.toThrow(/conflict/i);
  expect(await store.readFile("Personal/empty.json")).toBe("");
});
it("replays a successful batch safely", async () => {
  const changes = [{ rel: "Personal/new.json", before: null, after: "ok" }];
  const id = randomUUID();
  await publishIntegrationBatch(store, changes, id);
  await recoverIntegrationBatch(new VaultStore(root));
  await publishIntegrationBatch(store, changes, id);
  expect(await store.readFile("Personal/new.json")).toBe("ok");
});
it("recovers a persisted intent for a long Chinese book path after reopening", async () => {
  const rel = `Personal/Library/${"\u4e66".repeat(60)}.md`;
  const intent = { version: 1, operationId: randomUUID(), changes: [{ rel, before: "original\n", after: "updated\n" }] };
  await store.updateText(rel, () => "original\n");
  await store.updateText("Personal/integration-progress-recovery.json", () => JSON.stringify(intent));
  const reopened = new VaultStore(root);
  await recoverIntegrationBatch(reopened);
  expect(await reopened.readFile(rel)).toBe("updated\n");
  expect(await reopened.readFile("Personal/integration-progress-recovery.json")).toBe("null");
  const backups = await reopened.listFiles(".workasis-backups");
  expect(backups).toHaveLength(1);
  expect(await reopened.readFile(backups[0])).toBe("original\n");
  await recoverIntegrationBatch(reopened);
  expect(await reopened.listFiles(".workasis-backups")).toEqual(backups);
});
