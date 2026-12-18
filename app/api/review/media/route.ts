import { randomUUID } from "node:crypto";
import { lstat, realpath } from "node:fs/promises";
import path from "node:path";
import { vaultPath } from "@/lib/env";
import { relForReviewId, reviewDates, reviewKindOf } from "@/lib/review/data";
import { ATTACHMENTS_ROOT, extForMime, MAX_PHOTO_BYTES } from "@/lib/vault/attachments";

import { VaultStore } from "@/lib/vault/store";
import { parseDomainFilter } from "@/lib/mode";

export const runtime = "nodejs";

/** 附件存 `Personal/Attachments`(life-only):work 域复盘不提供图片附件。 */
function lifeOnly(request: Request): Response | null {
  const domain = parseDomainFilter(new URL(request.url).searchParams.get("domain"));
  if (domain === null || domain === "all")
    return Response.json({ error: "Invalid domain" }, { status: 400 });
  if (domain === "work")
    return Response.json({ error: "工作域复盘不支持图片附件" }, { status: 400 });
  return null;
}

const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
const raster = /\.(jpe?g|png|webp|gif|avif|bmp|heic|heif)$/i;
const unsafeReference = /[\[\]#|\\\x00-\x1f\x7f-\x9f]/;

function validId(id: unknown): id is string {
  return typeof id === "string" && reviewKindOf(id) !== null;
}

function item(id: string, rel: string) {
  return {
    path: rel,
    url: `/api/review/image?id=${encodeURIComponent(id)}&path=${encodeURIComponent(rel)}`,
    name: path.posix.basename(rel),
  };
}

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

export async function GET(request: Request) {
  const blocked = lifeOnly(request);
  if (blocked !== null) return blocked;
  const id = new URL(request.url).searchParams.get("id");
  if (!validId(id)) return error(400, "Invalid review id");
  try {
    const root = await realpath(vaultPath());
    if (!await safeDirectory(root, ATTACHMENTS_ROOT)) return error(403, "Unsafe attachment directory");
    const files = await new VaultStore(root).listFiles(ATTACHMENTS_ROOT);
    const dates = new Set(reviewDates(id));
    const items = [];
    for (const rel of files) {
      if (!raster.test(rel) || unsafeReference.test(rel)) continue;
      const resolved = await realpath(path.join(root, rel));
      if (!resolved.startsWith(path.join(root, ATTACHMENTS_ROOT) + path.sep)) continue;
      items.push(item(id, rel));
    }
    // Filename dates are a hint, not a filter: undated diary images remain selectable.
    const inPeriod = (rel: string) => dates.has(path.basename(rel).match(/\d{4}-\d{2}-\d{2}/)?.[0] ?? "");
    items.sort((a, b) => Number(inPeriod(b.path)) - Number(inPeriod(a.path)) || a.path.localeCompare(b.path));
    return Response.json({ items }, { headers });
  } catch {
    return error(500, "Unable to list review images");
  }
}

export async function POST(request: Request) {
  const blocked = lifeOnly(request);
  if (blocked !== null) return blocked;
  let form: FormData;
  try {
    if (!request.headers.get("content-type")?.toLowerCase().startsWith("multipart/form-data;")) {
      return error(400, "Expected multipart/form-data");
    }
    form = await request.formData();
  } catch {
    return error(400, "Expected multipart/form-data");
  }
  const id = form.get("id");
  if (!validId(id)) return error(400, "Invalid review id");
  const file = form.get("file");
  if (!file || typeof file === "string" || file.size === 0) return error(400, "Missing image file");
  const ext = extForMime(file.type);
  if (!ext) return error(400, "Unsupported image type");
  if (file.size > MAX_PHOTO_BYTES) return error(400, "Image exceeds 10MB limit");

  try {
    const root = await realpath(vaultPath());
    const directory = `${ATTACHMENTS_ROOT}/${relForReviewId(id).slice("Personal/".length, -3)}`;
    if (!await safeDirectory(root, directory)) return error(403, "Unsafe attachment directory");
    const basename = path.win32.basename(file.name);
    const stem = basename.slice(0, basename.length - path.extname(basename).length)
      .replace(/[^a-zA-Z0-9_-]/g, "-").slice(0, 80) || "photo";
    // A random suffix also avoids collisions between separate request/store instances.
    const rel = await new VaultStore(root).writeBinaryUnique(
      `${directory}/${stem}-${randomUUID()}${ext}`,
      new Uint8Array(await file.arrayBuffer()),
    );
    return Response.json(item(id, rel), { headers });
  } catch {
    return error(500, "Unable to upload review image");
  }
}
