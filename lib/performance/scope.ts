import path from "node:path";
import { lstat } from "node:fs/promises";
import type { VaultStore } from "@/lib/vault/store";

/** Portable archive paths cannot address NTFS alternate streams or device names. */
export function portablePathSegment(part: string): boolean {
  return !!part && part !== "." && part !== ".." &&
    !/[\\/:*?"<>|\x00-\x1f]/.test(part) && !/[. ]$/.test(part) &&
    !/^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(part);
}
/** Do not follow a symlink/junction or hard-linked file into another vault. */
export async function assertScopedPath(store: VaultStore, rel: string) {
  const parts = rel.split("/");
  if (parts.some(part => !portablePathSegment(part))) throw new Error("非法资料路径");
  let current = store.rootPath;
  for (let i=-1;i<parts.length;i++) {
    if(i>=0) current = path.join(current, parts[i]);
    try {
      const info = await lstat(current);
      if (info.isSymbolicLink()) throw new Error("资料路径不能通过符号链接");
      if (i<parts.length-1 && !info.isDirectory()) throw new Error("资料目录不是有效目录");
      if (i===parts.length-1 && !info.isDirectory() && (!info.isFile() || info.nlink !== 1))
        throw new Error("资料文件必须为本地普通文件，不能通过硬链接读取");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
}
