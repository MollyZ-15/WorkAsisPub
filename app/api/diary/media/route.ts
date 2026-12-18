import { randomUUID } from "node:crypto";
import { lstat, realpath } from "node:fs/promises";
import path from "node:path";
import { isValidDate } from "@/lib/date";
import { vaultPath } from "@/lib/env";
import { ATTACHMENTS_ROOT, extForMime, MAX_PHOTO_BYTES } from "@/lib/vault/attachments";
import { VaultStore } from "@/lib/vault/store";

export const runtime = "nodejs";

const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };

function error(status: number, message: string) {
  return Response.json({ error: message }, { status, headers });
}

// VaultStore rejects traversal but its writes follow parent symlinks.
async function safeDirectory(root: string, rel: string): Promise<boolean> {
  let current = root;
  for (const part of rel.split("/")) {
    current = path.join(current, part);
    try {
      const info = await lstat(current);
      if (info.isSymbolicLink() || !info.isDirectory()) return false;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return true;
      throw err;
    }
  }
  return true;
}

export async function POST(request: Request) {
  let form: FormData;
  try {
    if (!request.headers.get("content-type")?.toLowerCase().startsWith("multipart/form-data;")) {
      return error(400, "Expected multipart/form-data");
    }
    form = await request.formData();
  } catch {
    return error(400, "Expected multipart/form-data");
  }
  const date = form.get("date");
  if (typeof date !== "string" || !isValidDate(date)) return error(400, "Invalid diary date");
  const file = form.get("file");
  if (!file || typeof file === "string" || file.size === 0) return error(400, "Missing image file");
  const ext = extForMime(file.type);
  if (!ext) return error(400, "Unsupported image type");
  if (file.size > MAX_PHOTO_BYTES) return error(400, "Image exceeds 10MB limit");

  try {
    const root = await realpath(vaultPath());
    const directory = `${ATTACHMENTS_ROOT}/Diary/${date.slice(0, 4)}/${date.slice(5, 7)}`;
    if (!await safeDirectory(root, directory)) return error(403, "Unsafe attachment directory");
    const basename = path.win32.basename(file.name);
    const stem = basename.slice(0, basename.length - path.extname(basename).length)
      .replace(/[^a-zA-Z0-9_-]/g, "-").slice(0, 80) || "photo";
    // A random suffix also avoids collisions between separate request/store instances.
    const rel = await new VaultStore(root).writeBinaryUnique(
      `${directory}/${stem}-${randomUUID()}${ext}`,
      new Uint8Array(await file.arrayBuffer()),
    );
    return Response.json({
      path: rel,
      url: `/api/diary/image?date=${encodeURIComponent(date)}&path=${encodeURIComponent(rel)}`,
      name: path.posix.basename(rel),
    }, { headers });
  } catch {
    return error(500, "Unable to upload diary image");
  }
}
