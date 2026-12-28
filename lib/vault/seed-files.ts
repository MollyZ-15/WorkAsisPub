import { constants } from "node:fs";
import { lstat, mkdir, open, rename, unlink, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import path from "node:path";

// Initialization writes only fixed application-owned defaults. Never follow a
// symlink/junction in the selected vault, nor overwrite an existing seed.
function segments(rel: string): string[] {
  const parts = rel.split("/");
  if (!rel || path.isAbsolute(rel) || rel.includes("\\") || parts.some(p => !p || p === "." || p === ".." || p.includes(":"))) throw new Error("非法的模板路径");
  return parts;
}
async function statIfExists(file: string) {
  try { return await lstat(file); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return null; throw error; }
}
export async function ensureSeedDirectory(root: string, rel: string): Promise<void> {
  let dir = path.resolve(root);
  await mkdir(dir, { recursive: true });
  const rootStat = await lstat(dir);
  if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) throw new Error("expected a real directory, not a symlink");
  for (const name of segments(rel)) {
    dir = path.join(dir, name);
    await mkdir(dir).catch(error => { if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error; });
    const info = await lstat(dir);
    if (!info.isDirectory() || info.isSymbolicLink()) throw new Error("expected a real directory, not a symlink");
  }
}
// Read only a regular, unlinked file, checking all intermediate components.
export async function readSeedText(root: string, rel: string): Promise<string | null> {
  const parts = segments(rel);
  let file = path.resolve(root);
  const rootStat = await statIfExists(file);
  if (!rootStat) return null;
  if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) throw new Error("expected a real directory, not a symlink");
  for (const name of parts.slice(0,-1)) {
    file = path.join(file, name);
    const dir = await statIfExists(file);
    if (!dir) return null;
    if (!dir.isDirectory() || dir.isSymbolicLink()) throw new Error("expected a real directory, not a symlink");
  }
  file = path.join(file, parts.at(-1)!);
  const info = await statIfExists(file);
  if (!info) return null;
  if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1) throw new Error("expected a regular file without links");
  const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const opened = await handle.stat();
    if (!opened.isFile() || opened.nlink !== 1 || opened.ino !== info.ino || opened.dev !== info.dev) throw new Error("file changed before read");
    return await handle.readFile("utf8");
  } finally { await handle.close(); }
}
export async function seedTextIfMissing(root: string, rel: string, text: string): Promise<void> {
  if (await readSeedText(root, rel) !== null) return;
  const parts = segments(rel);
  if (parts.length > 1) await ensureSeedDirectory(root, parts.slice(0,-1).join("/"));
  else await mkdir(path.resolve(root), { recursive: true });
  const file = path.join(root, rel);
  try {
    const handle = await open(file, "wx", 0o600);
    try { await handle.writeFile(text, "utf8"); } finally { await handle.close(); }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    // Another writer created it. Validate that it is a regular local file,
    // then preserve its contents rather than replacing it.
    await readSeedText(root, rel);
  }
}
// Replace only a bit-for-bit known old seed. Back up first; a changed/custom
// file (including a blank file) is never migrated. Atomic rename of a temp
// file avoids truncation on failed writes. The checked read also detects edits
// made while preparing the migration (not an OS-level concurrent CAS).
export async function upgradeExactSeed(root: string, rel: string, old: string, next: string, backupRel: string): Promise<void> {
  if (await readSeedText(root, rel) !== old) return;
  await seedTextIfMissing(root, backupRel, old);
  if (await readSeedText(root, backupRel) !== old) throw new Error("已有备份与待升级模板不一致，保留原文件");
  const file = path.join(root, rel);
  const tmp = file + ".workasis-seed-" + randomUUID();
  try {
    await writeFile(tmp, next, { flag: "wx", encoding: "utf8", mode: 0o600 });
    if (await readSeedText(root, rel) !== old) throw new Error("文件已更改，保留用户内容");
    await rename(tmp, file);
  } finally { await unlink(tmp).catch(error => { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }); }
}
