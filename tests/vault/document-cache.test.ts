import { mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, it, vi } from "vitest";
import { VaultDocumentCache } from "@/lib/vault/document-cache";
import { VaultStore } from "@/lib/vault/store";

it("reuses parsed data and notices external same-size edits with restored mtime", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "workasis-document-cache-"));
  try {
    const store = new VaultStore(root);
    const cache = new VaultDocumentCache<string>();
    const rel = "entry.md";
    const file = path.join(root, rel);
    const time = new Date("2026-01-01T00:00:00Z");
    const load = vi.fn(() => store.readFile(rel));
    await writeFile(file, "first");
    await utimes(file, time, time);
    expect(await cache.read(store, rel, "", load)).toBe("first");
    expect(await cache.read(store, rel, "", load)).toBe("first");
    expect(load).toHaveBeenCalledTimes(1);
    await writeFile(file, "other");
    await utimes(file, time, time);
    expect(await cache.read(store, rel, "", load)).toBe("other");
    expect(await cache.read(store, rel, "new-context", load)).toBe("other");
    expect(load).toHaveBeenCalledTimes(3);
  } finally { await rm(root, { recursive: true, force: true }); }
});
