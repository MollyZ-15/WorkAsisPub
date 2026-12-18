import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as fs from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { VaultStore } from "@/lib/vault/store";
vi.mock("node:fs/promises", async (importOriginal) => ({
  ...(await importOriginal<typeof import("node:fs/promises")>()),
}));
let dir: string;
let store: VaultStore;
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(tmpdir(), "checked-"));
  store = new VaultStore(dir);
});
afterEach(async () => {
  vi.restoreAllMocks();
  await fs.rm(dir, { recursive: true, force: true });
});
it("distinguishes missing from empty and checks expected preimages", async () => {
  expect(await store.readTextIfExists("a.json")).toBeNull();
  await store.updateText("a.json", () => "");
  expect(await store.readTextIfExists("a.json")).toBe("");
  await expect(
    store.updateText("a.json", () => "bad", { expectedText: null }),
  ).rejects.toThrow();
  expect(await store.readFile("a.json")).toBe("");
});
it("detects an external edit after temp write and leaves that edit intact", async () => {
  await store.updateText("a.json", () => "before");
  const original = fs.writeFile;
  vi.spyOn(fs, "writeFile").mockImplementation(async (...args) => {
    await original(...args);
    if (String(args[0]).includes(".tmp-"))
      await original(path.join(dir, "a.json"), "external");
  });
  await expect(
    store.updateText("a.json", () => "after", { checked: true }),
  ).rejects.toThrow();
  expect(await store.readFile("a.json")).toBe("external");
  expect(await fs.readdir(dir)).toEqual(["a.json"]);
});
it("retains unique backups and restores only the selected file with writers stopped", async () => {
  await store.updateText("a.json", () => "original\n");
  await store.updateText("other.json", () => "untouched");
  await store.updateText("a.json", () => "second", {
    checked: true,
    backup: true,
  });
  await store.updateText("a.json", () => "third", {
    checked: true,
    backup: true,
  });
  const backups = await store.listFiles(".workasis-backups");
  expect(backups).toHaveLength(2);
  const bytes = await Promise.all(backups.map((rel) => store.readFile(rel)));
  expect(bytes.sort()).toEqual(["original\n", "second"]);
  const original = bytes.find((text) => text === "original\n")!;
  await store.updateText("a.json", () => original, { expectedText: "third" });
  expect(await store.readFile("a.json")).toBe("original\n");
  expect(await store.readFile("other.json")).toBe("untouched");
});
it("backs up a valid long Chinese filename without exceeding component limits", async () => {
  const rel = `Personal/Library/${"\u4e66".repeat(60)}.md`;
  expect(Buffer.byteLength(path.basename(rel))).toBeLessThanOrEqual(255);
  await store.updateText(rel, () => "original\n");
  await store.updateText(rel, () => "second", { expectedText: "original\n", backup: true });
  await store.updateText(rel, () => "third", { expectedText: "second", backup: true });
  const backups = await store.listFiles(".workasis-backups");
  expect(backups).toHaveLength(2);
  for (const backup of backups) expect(Buffer.byteLength(path.basename(backup))).toBeLessThanOrEqual(255);
  expect((await Promise.all(backups.map(backup => store.readFile(backup)))).sort()).toEqual(["original\n", "second"]);
  expect(await store.readFile(rel)).toBe("third");
  await expect(store.updateText(rel, () => "lost", { expectedText: "second", backup: true })).rejects.toThrow(/changed/i);
  await store.updateText(rel, raw => raw, { checked: true, backup: true });
  expect(await store.listFiles(".workasis-backups")).toEqual(backups);
  expect(await store.listDir("Personal/Library")).toEqual([path.basename(rel)]);
});
it("keeps backups for long nested paths with the same basename distinct", async () => {
  const nested = Array.from({ length: 5 }, () => "\u4e66".repeat(20)).join("/");
  const rels = [`Personal/${nested}/a/book.md`, `Personal/${nested}/b/book.md`];
  for (const [i, rel] of rels.entries()) {
    await store.updateText(rel, () => `original-${i}`);
    await store.updateText(rel, () => "updated", { checked: true, backup: true });
  }
  const backups = await store.listFiles(".workasis-backups");
  expect(backups).toHaveLength(2);
  expect(new Set(backups.map(backup => path.basename(backup).slice(0, 64))).size).toBe(2);
  expect((await Promise.all(backups.map(backup => store.readFile(backup)))).sort()).toEqual(["original-0", "original-1"]);
  for (const rel of rels) expect(await store.readFile(rel)).toBe("updated");
});
it("keeps legacy encoded backups readable and restorable alongside new backups", async () => {
  const rel = "Personal/Library/Old.md";
  const legacy = ".workasis-backups/Personal%2FLibrary%2FOld.md-00000000-0000-4000-8000-000000000000.bak";
  await fs.mkdir(path.join(dir, ".workasis-backups"));
  await fs.writeFile(path.join(dir, legacy), "legacy original\n");
  await store.updateText(rel, () => "current");
  await store.updateText(rel, () => "updated", { backup: true });
  const reopened = new VaultStore(dir);
  expect(await reopened.listFiles(".workasis-backups")).toContain(legacy);
  const original = await reopened.readFile(legacy);
  await reopened.updateText(rel, () => original, { expectedText: "updated" });
  expect(await reopened.readFile(rel)).toBe("legacy original\n");
  expect(await reopened.readFile(legacy)).toBe("legacy original\n");
});
it("leaves the original intact on disk failure and allows subsequent writes", async () => {
  await store.updateText("a.json", () => "original");
  vi.spyOn(fs, "writeFile").mockRejectedValueOnce(
    Object.assign(new Error("disk full"), { code: "ENOSPC" }),
  );
  await expect(
    store.updateText("a.json", () => "lost", { checked: true }),
  ).rejects.toThrow("disk full");
  expect(await store.readFile("a.json")).toBe("original");
  await store.updateText("a.json", () => "next", { expectedText: "original" });
  expect(await store.readFile("a.json")).toBe("next");
});
it("does not overwrite when backup creation or rename is denied", async () => {
  await store.updateText("a.json", () => "original");
  const original = fs.writeFile;
  const write = vi
    .spyOn(fs, "writeFile")
    .mockImplementation(async (...args) => {
      if (String(args[0]).endsWith(".bak"))
        throw Object.assign(new Error("permission"), { code: "EACCES" });
      await original(...args);
    });
  await expect(
    store.updateText("a.json", () => "next", { backup: true }),
  ).rejects.toThrow("permission");
  expect(await store.readFile("a.json")).toBe("original");
  write.mockRestore();
  vi.spyOn(fs, "rename").mockRejectedValueOnce(new Error("rename denied"));
  await expect(
    store.updateText("a.json", () => "next", { checked: true }),
  ).rejects.toThrow("rename denied");
  expect(await store.readFile("a.json")).toBe("original");
  expect(
    (await fs.readdir(dir)).filter((name) => name.includes(".tmp-")),
  ).toEqual([]);
});
