import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { GET, POST } from "@/app/api/review/media/route";
import { GET as image } from "@/app/api/review/image/route";
import { MAX_PHOTO_BYTES } from "@/lib/vault/attachments";

let temp: string;
let root: string;
const id = "2026-09-W2";
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aL1sAAAAASUVORK5CYII=", "base64");

beforeEach(async () => {
  temp = await mkdtemp(path.join(tmpdir(), "review-media-"));
  root = path.join(temp, "vault");
  await mkdir(root);
  vi.stubEnv("VAULT_PATH", root);
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(temp, { recursive: true, force: true });
});

async function seed(rel: string, data: Uint8Array = png) {
  await mkdir(path.dirname(path.join(root, rel)), { recursive: true });
  await writeFile(path.join(root, rel), data);
}

function get(reviewId = id) {
  return GET(new Request(`http://localhost/api/review/media?id=${encodeURIComponent(reviewId)}`));
}

function post(reviewId = id, name = "photo.png", type = "image/png", data: Uint8Array = png) {
  const form = new FormData();
  form.set("id", reviewId);
  form.set("file", new Blob([new Uint8Array(data)], { type }), name);
  return POST(new Request("http://localhost/api/review/media", { method: "POST", body: form }));
}

describe("review media", () => {
  it("uploads only review attachments, preserves original sources and notes, and serves returned URLs", async () => {
    const sources = ["Personal/Attachments/Habits/2026/09/original.png", "Personal/Attachments/Diary/original.png", "Personal/Daily/2026/09/2026-09-10.md", "Personal/Reviews/2026/09/2026-09-W2.md"];
    for (const rel of sources) await seed(rel);
    const results = await Promise.all([post(), post()]);
    const items = await Promise.all(results.map(async (response) => {
      expect(response.status).toBe(200);
      return response.json();
    }));
    expect(items[0].path).not.toBe(items[1].path);
    for (const result of items) {
      expect(Object.keys(result).sort()).toEqual(["name", "path", "url"]);
      expect(result.path).toMatch(/^Personal\/Attachments\/Reviews\/2026\/09\/2026-09-W2\/photo-[\da-f-]+\.png$/);
      expect(result.name).toBe(path.basename(result.path));
      expect(result.url).toBe(`/api/review/image?id=${id}&path=${encodeURIComponent(result.path)}`);
      expect(await readFile(path.join(root, result.path))).toEqual(png);
      expect(Buffer.from(await (await image(new Request(`http://localhost${result.url}`))).arrayBuffer())).toEqual(png);
    }
    await get();
    for (const rel of sources) expect(await readFile(path.join(root, rel))).toEqual(png);
    expect((await readdir(root, { recursive: true })).filter((rel) => rel.endsWith(".png"))).toHaveLength(4);
  });

  it("lists all raster attachment sources, preferring dated images in the review period", async () => {
    const files = ["Habits/2026/09/2026-09-10-run.png", "Diary/old.jpeg", "Diary/2025-01-01.png", "Reviews/2026/old.webp", "other.AVIF", "other.bmp", "other.heic", "other.heif", "other.gif"];
    for (const rel of files) await seed(`Personal/Attachments/${rel}`);
    for (const rel of ["bad.svg", "bad.html", "note.md", "bad]]injection.png", "bad#injection.png"]) await seed(`Personal/Attachments/${rel}`);
    await seed("elsewhere/outside.png");
    const before = await readdir(root, { recursive: true });
    const response = await get();
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    const { items } = await response.json();
    expect(items[0].path).toBe(`Personal/Attachments/${files[0]}`);
    expect(items.map((entry: { path: string }) => entry.path).sort()).toEqual(files.map((rel) => `Personal/Attachments/${rel}`).sort());
    expect(await readdir(root, { recursive: true })).toEqual(before);
  });

  it("returns an empty picker without creating directories", async () => {
    expect(await (await get()).json()).toEqual({ items: [] });
    expect(await readdir(root)).toEqual([]);
  });

  it.each(["", "../2026", "2026/09", "2026-00", "2026-13", "2026-09-W0", "2026-09-W99", "2026-09-10", "2026-09]]"]) ("rejects invalid id %j without writes", async (invalid) => {
    expect((await get(invalid)).status).toBe(400);
    expect((await post(invalid)).status).toBe(400);
    expect(await readdir(root)).toEqual([]);
  });

  it.each([
    ["2026", "2026/2026"],
    ["2026-09", "2026/09/2026-09"],
    [id, "2026/09/2026-09-W2"],
  ])("archives attachments by the review period for %s", async (reviewId, directory) => {
    const response = await post(reviewId);
    expect(response.status).toBe(200);
    const result = await response.json();
    expect(result.path).toBe(`Personal/Attachments/Reviews/${directory}/${result.name}`);
    expect((await get(reviewId)).status).toBe(200);
  });

  it.each(["image/svg+xml", "text/html", "application/octet-stream", "image/avif", ""]) ("rejects upload MIME %j", async (type) => {
    expect((await post(id, "fake.png", type)).status).toBe(400);
    expect(await readdir(root)).toEqual([]);
  });

  it("rejects empty and oversized files, accepts exactly 10MB", async () => {
    expect((await post(id, "empty.png", "image/png", new Uint8Array())).status).toBe(400);
    expect((await post(id, "large.png", "image/png", new Uint8Array(MAX_PHOTO_BYTES + 1))).status).toBe(400);
    expect(await readdir(root)).toEqual([]);
    expect((await post(id, "max.png", "image/png", new Uint8Array(MAX_PHOTO_BYTES))).status).toBe(200);
  });

  it("rejects malformed bodies and missing fields", async () => {
    expect((await GET(new Request("http://localhost/api/review/media"))).status).toBe(400);
    expect((await POST(new Request("http://localhost/api/review/media", { method: "POST", body: "bad" }))).status).toBe(400);
    for (const field of ["id", "file"]) {
      const form = new FormData();
      form.set(field, field === "id" ? id : "not a file");
      expect((await POST(new Request("http://localhost/api/review/media", { method: "POST", body: form }))).status).toBe(400);
    }
  });

  it("uses MIME extensions and removes traversal and wiki syntax from uploaded names", async () => {
    const response = await post(id, "../../evil]]|#<script>.svg");
    expect(response.status).toBe(200);
    const result = await response.json();
    expect(result.name).toMatch(/^[a-zA-Z0-9_-]+\.png$/);
    expect(result.path).toBe(`Personal/Attachments/Reviews/2026/09/${id}/${result.name}`);
  });

  it.each(["Personal", "Personal/Attachments", "Personal/Attachments/Reviews", "Personal/Attachments/Reviews/2026", "Personal/Attachments/Reviews/2026/09", `Personal/Attachments/Reviews/2026/09/${id}`])("rejects uploads through symlinked parent %s", async (parent) => {
    const outside = path.join(temp, "outside");
    await mkdir(outside);
    await mkdir(path.dirname(path.join(root, parent)), { recursive: true });
    await symlink(outside, path.join(root, parent));
    expect((await post()).status).toBe(403);
    expect(await readdir(outside)).toEqual([]);
    if (["Personal", "Personal/Attachments"].includes(parent)) expect((await get()).status).toBe(403);
  });

  it("omits file and nested directory symlinks from the picker", async () => {
    await seed("Personal/Attachments/real.png");
    await writeFile(path.join(temp, "secret.png"), png);
    await symlink(path.join(temp, "secret.png"), path.join(root, "Personal/Attachments/secret.png"));
    await symlink(temp, path.join(root, "Personal/Attachments/outside"));
    const { items } = await (await get()).json();
    expect(items.map((entry: { name: string }) => entry.name)).toEqual(["real.png"]);
  });
});
