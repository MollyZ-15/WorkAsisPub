import { createHash, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readdir, rm, symlink, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, it } from "vitest";
import { retainVaultBackups } from "@/lib/vault/backup-retention";

it("preserves all 7 days and three per source, ignores symlinks and unknown names", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "retention-"));
  const dir = path.join(root, ".workasis-backups");
  const now = Date.UTC(2026, 10, 1);
  try {
    await mkdir(dir);
    const add = async (rel: string, age: number, legacy = false) => {
      const key = legacy ? encodeURIComponent(rel) : createHash("sha256").update(rel).digest("hex");
      const file = path.join(dir, key + "-" + randomUUID() + ".bak");
      await writeFile(file, "test");
      const time = new Date(now - age * 86400000);
      await utimes(file, time, time);
      return file;
    };
    const old = await add("Personal/a.md", 8, true);
    for (const age of [1, 2, 3, 7]) await add("Personal/a.md", age);
    for (const age of [8, 9, 10, 11]) await add("Personal/b.md", age);
    await add("Personal/c.md", 100);
    await writeFile(path.join(dir, "unrelated.bak"), "");
    await symlink(old, path.join(dir, "a".repeat(64) + "-" + randomUUID() + ".bak"));
    expect(await retainVaultBackups(root, false, now)).toMatchObject({ count: 2, scanned: 12 });
    expect(await retainVaultBackups(root, true, now)).toMatchObject({ count: 2, scanned: 12 });
    expect(await readdir(dir)).not.toContain(path.basename(old));
    expect(await retainVaultBackups(root, true, now)).toMatchObject({ count: 0, scanned: 10 });
  } finally { await rm(root, { recursive: true, force: true }); }
});
