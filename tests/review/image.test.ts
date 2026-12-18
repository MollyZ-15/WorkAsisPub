import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { GET } from "@/app/api/review/image/route";
import { GET as getDiaryImage } from "@/app/api/diary/image/route";
import { relForReviewId } from "@/lib/review/data";

let tempDir: string;
let vaultDir: string;
const id = "2026-09-W2";
const noteDir = path.dirname(relForReviewId(id));
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aL1sAAAAASUVORK5CYII=", "base64");

beforeEach(async () => {
  tempDir = await mkdtemp(path.join(tmpdir(), "review-image-"));
  vaultDir = path.join(tempDir, "vault");
  await mkdir(vaultDir);
  vi.stubEnv("VAULT_PATH", vaultDir);
  vi.stubEnv("APP_DB_PATH", path.join(tempDir, "app.db"));
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(tempDir, { recursive: true, force: true });
});

async function seed(rel: string, bytes: Uint8Array = png) {
  const target = path.join(vaultDir, rel);
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, bytes);
}

function get(reference: string, reviewId = id) {
  const query = new URLSearchParams({ path: reference, id: reviewId });
  return GET(new Request(`http://localhost/api/review/image?${query}`));
}

describe("GET /api/diary/image", () => {
  const getDiary = (reference: string, date = "2026-09-09") => getDiaryImage(
    new Request(`http://localhost/api/diary/image?${new URLSearchParams({ date, path: reference })}`),
  );

  it("resolves daily-note relative paths, vault paths and unique basenames", async () => {
    await seed("Daily/2026/09/images/photo.png");
    await seed("Attachments/shared.png");
    for (const reference of ["images/photo.png", "../../../Attachments/shared.png", "Attachments/shared.png", "shared.png"]) {
      const response = await getDiary(reference);
      expect(response.status).toBe(200);
      expect(Buffer.from(await response.arrayBuffer())).toEqual(png);
      expect(response.headers.get("cache-control")).toContain("private");
    }
    expect((await getDiary("images/photo.png", "2026-08-09")).status).toBe(404);
  });

  it("rejects invalid dates, unsafe paths and escaping symlinks", async () => {
    expect((await getDiary("photo.png", "2026-02-30")).status).toBe(400);
    expect((await getDiary("photo.png", "")).status).toBe(400);
    expect((await getDiary("../../../../outside.png")).status).toBe(403);
    expect((await getDiary("/tmp/photo.png")).status).toBe(400);
    await writeFile(path.join(tempDir, "secret.png"), png);
    await symlink(path.join(tempDir, "secret.png"), path.join(vaultDir, "escape.png"));
    expect((await getDiary("escape.png")).status).toBe(403);
  });
});

describe("GET /api/review/image", () => {
  it("serves exact vault-root paths and private image headers", async () => {
    await seed("Attachments/photo.png");
    const response = await get("Attachments/photo.png");
    expect(response.status).toBe(200);
    expect(Buffer.from(await response.arrayBuffer())).toEqual(png);
    expect(response.headers.get("content-type")).toBe("image/png");
    expect(response.headers.get("cache-control")).toBe("private, no-cache, no-store, max-age=0");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
  });

  it("prefers the root match over a note-relative match", async () => {
    await seed("photo.png");
    await seed(`${noteDir}/photo.png`, Buffer.from("other"));
    expect(Buffer.from(await (await get("photo.png")).arrayBuffer())).toEqual(png);
  });

  it("resolves review-note paths and normalizes .. within the vault", async () => {
    await seed(`${noteDir}/images/photo.png`);
    await seed("Personal/Reviews/2026/photo.png");
    await seed("Attachments/root.png");
    for (const reference of ["images/photo.png", "./images/photo.png", "../photo.png", "../../../../Attachments/root.png"]) {
      expect((await get(reference)).status).toBe(200);
    }
  });

  it("uses the year review directory for yearly ids", async () => {
    await seed("Personal/Reviews/2026/photo.png");
    expect((await get("./photo.png", "2026")).status).toBe(200);
  });

  it("finds a unique Obsidian basename but rejects ambiguous matches", async () => {
    await seed("Attachments/a/photo.png");
    expect((await get("photo.png")).status).toBe(200);
    await seed("Attachments/b/photo.png");
    expect((await get("photo.png")).status).toBe(409);
    expect((await get("missing/photo.png")).status).toBe(404);
  });

  it("decodes query transport once, preserving literal percent sequences", async () => {
    await seed("Attachments/a b+#.png");
    await seed("Attachments/literal%20name.png");
    expect((await get("Attachments/a b+#.png")).status).toBe(200);
    expect((await get("Attachments/literal%20name.png")).status).toBe(200);
    expect((await get("Attachments/a%20b%2B%23.png")).status).toBe(404);
    expect((await get("%2e%2e%2foutside.png")).status).toBe(404);
  });

  it("rejects traversal outside the vault, including sibling prefix paths", async () => {
    await mkdir(path.join(tempDir, "vault-other"));
    await writeFile(path.join(tempDir, "vault-other/photo.png"), png);
    expect((await get("../../../../../vault-other/photo.png")).status).toBe(403);
  });

  it.each(["/tmp/photo.png", "//host/photo.png", "C:/photo.png", "C:photo.png", "https://host/photo.png", "file:photo.png", "data:image/png", "a\\photo.png", "a\u0000.png", "a\n.png", "a\u007f.png"])("rejects unsafe reference %j", async (reference) => {
    const response = await get(reference);
    expect(response.status).toBe(400);
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("cache-control")).toContain("private");
  });

  it("rejects source file and parent symlinks escaping the vault", async () => {
    await writeFile(path.join(tempDir, "secret.png"), png);
    await symlink(path.join(tempDir, "secret.png"), path.join(vaultDir, "escape.png"));
    await symlink(tempDir, path.join(vaultDir, "outside"));
    expect((await get("escape.png")).status).toBe(403);
    expect((await get("outside/secret.png")).status).toBe(403);
  });

  it("does not follow directory or file symlinks in basename scans", async () => {
    await mkdir(path.join(tempDir, "outside"));
    await writeFile(path.join(tempDir, "outside/secret.png"), png);
    await symlink(path.join(tempDir, "outside"), path.join(vaultDir, "linked"));
    await mkdir(path.join(vaultDir, "Attachments"));
    await symlink(path.join(tempDir, "outside/secret.png"), path.join(vaultDir, "Attachments/secret.png"));
    expect((await get("secret.png")).status).toBe(404);
    await seed("real/secret.png");
    expect((await get("secret.png")).status).toBe(200);
  });

  it("permits contained symlinks but not a raster alias for an unsupported file", async () => {
    await seed("Attachments/photo.png");
    await symlink(path.join(vaultDir, "Attachments/photo.png"), path.join(vaultDir, "alias.png"));
    expect((await get("alias.png")).status).toBe(200);
    await seed("image.svg");
    await symlink(path.join(vaultDir, "image.svg"), path.join(vaultDir, "fake.png"));
    expect((await get("fake.png")).status).toBe(415);
  });

  it.each(["jpg", "jpeg", "png", "gif", "webp", "avif", "bmp", "heic", "heif", "PNG"])("allows .%s", async (ext) => {
    await seed(`photo.${ext}`);
    const response = await get(`photo.${ext}`);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe(`image/${["jpg", "jpeg"].includes(ext) ? "jpeg" : ext.toLowerCase()}`);
  });

  it.each(["svg", "html", "md", "pdf", "tiff", "ico"])("rejects unsupported .%s", async (ext) => {
    await seed(`file.${ext}`);
    expect((await get(`file.${ext}`)).status).toBe(415);
  });

  it("handles missing files, directories, and missing or invalid parameters", async () => {
    expect((await get("missing.png")).status).toBe(404);
    await mkdir(path.join(vaultDir, "directory.png"));
    expect((await get("directory.png")).status).toBe(404);
    expect((await get("photo.png", "../2026")).status).toBe(400);
    for (const query of ["", `id=${id}`, "path=photo.png", `id=${id}&path=`]) {
      expect((await GET(new Request(`http://localhost/api/review/image?${query}`))).status).toBe(400);
    }
  });
});
