import { createHash } from "node:crypto";
import { lstat, readdir, unlink } from "node:fs/promises";
import path from "node:path";

const DAY = 86400000;
const backupName = /^(.+)-[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}\.bak$/;

function sourceKey(name: string) {
  const id = backupName.exec(name)?.[1];
  if (!id || /^[a-f0-9]{64}$/.test(id)) return id;
  // Legacy filenames used encodeURIComponent(relativePath).
  try {
    const rel = decodeURIComponent(id);
    if (encodeURIComponent(rel) !== id || !rel.includes("/") || rel.split("/").some(p => !p || p === "." || p === "..")) return;
    return createHash("sha256").update(rel).digest("hex");
  } catch { return; }
}

export async function retainVaultBackups(root: string, apply = false, now = Date.now()) {
  const dir = path.join(root, ".workasis-backups");
  const folder = await lstat(dir).catch(e => { if (e.code !== "ENOENT") throw e; });
  if (!folder) return;
  if (!folder.isDirectory()) throw new Error("Invalid backup directory");
  type Version = { file: string; time: number; ino: number; size: number };
  const groups = new Map<string, Version[]>();
  const files = await readdir(dir, { withFileTypes: true });
  for (const entry of files) {
    const key = sourceKey(entry.name);
    if (!key || !entry.isFile()) continue;
    const file = path.join(dir, entry.name);
    const info = await lstat(file);
    if (!info.isFile() || info.nlink !== 1) continue;
    const versions = groups.get(key) ?? [];
    versions.push({ file, time: info.mtimeMs, ino: info.ino, size: info.size });
    groups.set(key, versions);
  }
  let count = 0, bytes = 0;
  for (const versions of groups.values()) {
    versions.sort((a, b) => b.time - a.time || b.file.localeCompare(a.file));
    for (const v of versions.slice(3)) {
      if (v.time >= now - 7 * DAY) continue;
      if (apply) {
        const current = await lstat(v.file);
        if (!current.isFile() || current.nlink !== 1 || current.ino !== v.ino ||
            current.mtimeMs !== v.time || current.size !== v.size) continue;
        await unlink(v.file);
      }
      count++;
      bytes += v.size;
    }
  }
  return { apply, scanned: files.length, groups: groups.size, count, bytes };
}

export function startBackupRetention(root: string) {
  const shared = globalThis as typeof globalThis & { workasisRetention?: NodeJS.Timeout };
  if (shared.workasisRetention) return;
  const run = async () => {
    try { console.info("[vault-retention]", JSON.stringify(await retainVaultBackups(root, true))); }
    catch (error) { console.error("[vault-retention] failed", error); }
    finally { shared.workasisRetention = setTimeout(run, DAY); shared.workasisRetention.unref(); }
  };
  shared.workasisRetention = setTimeout(run, 60_000);
  shared.workasisRetention.unref();
}
