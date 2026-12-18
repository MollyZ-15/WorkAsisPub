import path from "node:path";
import { VaultStore } from "@/lib/vault/store";
import { ATTACHMENTS_ROOT } from "@/lib/vault/attachments";

import { vaultPath } from "@/lib/env";

const MIME_BY_EXT: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".heic": "image/heic",
  ".heif": "image/heif",
};

/**
 * GET /api/attachments?path=<vault 相对路径> — 读取 vault 附件二进制。
 * 只允许 Personal/Attachments/ 下的文件；路径穿越由 VaultStore.resolve 拦截。
 */
export async function GET(request: Request) {
  const rel = new URL(request.url).searchParams.get("path");
  if (rel === null || !rel.startsWith(`${ATTACHMENTS_ROOT}/`)) {
    return Response.json({ error: "非法的附件路径" }, { status: 400 });
  }
  const mime = MIME_BY_EXT[path.extname(rel).toLowerCase()];
  if (mime === undefined) {
    return Response.json({ error: "不支持的附件类型" }, { status: 400 });
  }

  let data: Buffer | null;
  try {
    data = await new VaultStore(vaultPath()).readBinary(rel);
  } catch {
    // resolve 拒绝的路径（含 .. 等）
    return Response.json({ error: "非法的附件路径" }, { status: 400 });
  }
  if (data === null) {
    return Response.json({ error: "附件不存在" }, { status: 404 });
  }
  return new Response(new Uint8Array(data), {
    headers: {
      "content-type": mime,
      "x-content-type-options": "nosniff",
      "cache-control": "private, max-age=31536000, immutable",
    },
  });
}
