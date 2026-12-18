import { readFile, realpath, stat } from "node:fs/promises";
import path from "node:path";
import { vaultPath } from "@/lib/env";
import { VaultStore } from "@/lib/vault/store";

const imageTypes: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".bmp": "image/bmp",
  ".heic": "image/heic",
  ".heif": "image/heif",
};

export async function serveMarkdownImage(request: Request, noteRel: string) {
  const headers = {
    "Cache-Control": "private, no-cache, no-store, max-age=0",
    "X-Content-Type-Options": "nosniff",
  };
  const error = (status: number, message: string) =>
    Response.json({ error: message }, { status, headers });
  // URLSearchParams is the only decoding layer; markdown decoding belongs to the client.
  const query = new URL(request.url).searchParams;
  const reference = query.get("path");
  if (!reference || /^[a-z][a-z\d+.-]*:/i.test(reference) ||
      path.posix.isAbsolute(reference) || path.win32.isAbsolute(reference) ||
      /[\\\x00-\x1f\x7f-\x9f]/.test(reference)) {
    return error(400, "Invalid image reference");
  }
  const contentType = imageTypes[path.extname(reference).toLowerCase()];
  if (!contentType) return error(415, "Unsupported image type");

  try {
    const root = await realpath(vaultPath());
    const inside = (file: string) => file === root || file.startsWith(root + path.sep);
    const rootCandidate = path.resolve(root, reference);
    const noteCandidate = path.resolve(root, path.dirname(noteRel), reference);
    if (!inside(noteCandidate)) return error(403, "Image is outside the vault");

    const serve = async (candidate: string): Promise<Response | null> => {
      try {
        const source = await realpath(candidate);
        if (!inside(source)) return error(403, "Image is outside the vault");
        if (!(await stat(source)).isFile()) return null;
        if (!imageTypes[path.extname(source).toLowerCase()]) {
          return error(415, "Unsupported image type");
        }
        const bytes = await readFile(source);
        return new Response(new Uint8Array(bytes), {
          headers: { ...headers, "Content-Type": contentType },
        });
      } catch (err) {
        if (["ENOENT", "ENOTDIR"].includes((err as NodeJS.ErrnoException).code ?? "")) return null;
        throw err;
      }
    };

    for (const candidate of new Set([rootCandidate, noteCandidate])) {
      // A leading .. may escape the root interpretation but still be note-relative.
      if (!inside(candidate)) continue;
      const response = await serve(candidate);
      if (response) return response;
    }
    if (!reference.includes("/")) {
      // listFiles does not follow symlinks; serve also checks each selected realpath.
      const files = await new VaultStore(root).listFiles(".");
      const matches = files.filter((file) => path.basename(file) === reference);
      if (matches.length > 1) return error(409, "Ambiguous image reference");
      if (matches.length === 1) {
        const response = await serve(path.resolve(root, matches[0]));
        if (response) return response;
      }
    }
    return error(404, "Image not found");
  } catch {
    return error(500, "Unable to read image");
  }
}
