import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { POST } from "@/app/api/diary/media/route";
import { GET as image } from "@/app/api/diary/image/route";
import { MAX_PHOTO_BYTES } from "@/lib/vault/attachments";

let temp: string;
let root: string;
const date = "2026-09-10";
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aL1sAAAAASUVORK5CYII=", "base64");

beforeEach(async () => {
  temp = await mkdtemp(path.join(tmpdir(), "diary-media-"));
  root = path.join(temp, "vault");
  await mkdir(root);
  vi.stubEnv("VAULT_PATH", root);
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(temp, { recursive: true, force: true });
});

function post(diaryDate = date, name = "photo.png", type = "image/png", data: Uint8Array = png) {
  const form = new FormData();
  form.set("date", diaryDate);
  form.set("file", new Blob([new Uint8Array(data)], { type }), name);
  return POST(new Request("http://localhost/api/diary/media", { method: "POST", body: form }));
}

describe("diary media upload", () => {
  it("stores unique concurrent uploads, serves returned URL bytes, and preserves notes and sources", async () => {
    const sources = [
      "Personal/Daily/2026/09/2026-09-10.md",
      "Personal/Reviews/2026/09/2026-09-W2.md",
      "Personal/Attachments/Habits/2026/09/original.png",
      "Personal/Attachments/Diary/2026/09/photo.png",
    ];
    for (const rel of sources) {
      await mkdir(path.dirname(path.join(root, rel)), { recursive: true });
      await writeFile(path.join(root, rel), "original content\n");
    }
    const before = await readdir(root, { recursive: true });
    const responses = await Promise.all([post(), post()]);
    const items = await Promise.all(responses.map(async (response) => {
      expect(response.status).toBe(200);
      expect(response.headers.get("cache-control")).toBe("private, no-store");
      expect(response.headers.get("x-content-type-options")).toBe("nosniff");
      return response.json();
    }));
    expect(items[0].path).not.toBe(items[1].path);
    for (const item of items) {
      expect(Object.keys(item).sort()).toEqual(["name", "path", "url"]);
      expect(item.path).toMatch(/^Personal\/Attachments\/Diary\/2026\/09\/photo-[\da-f-]+\.png$/);
      expect(item.name).toBe(path.basename(item.path));
      expect(item.url).toBe(`/api/diary/image?date=${date}&path=${encodeURIComponent(item.path)}`);
      expect(await readFile(path.join(root, item.path))).toEqual(png);
      const served = await image(new Request(`http://localhost${item.url}`));
      expect(served.status).toBe(200);
      expect(served.headers.get("content-type")).toBe("image/png");
      expect(Buffer.from(await served.arrayBuffer())).toEqual(png);
    }
    for (const rel of sources) expect(await readFile(path.join(root, rel), "utf8")).toBe("original content\n");
    const portable = (rel: string) => rel.split(path.sep).join("/");
    expect((await readdir(root, { recursive: true })).map(portable).sort()).toEqual([...before.map(portable), ...items.map((item) => item.path)].sort());
  });

  it.each(["2024-02-29", "2027-01-01"])("archives %s by year/month without creating a note", async (diaryDate) => {
    const response = await post(diaryDate);
    expect(response.status).toBe(200);
    const item = await response.json();
    expect(item.path).toBe(`Personal/Attachments/Diary/${diaryDate.slice(0, 4)}/${diaryDate.slice(5, 7)}/${item.name}`);
    expect(await readdir(path.join(root, "Personal"))).toEqual(["Attachments"]);
    expect(Buffer.from(await (await image(new Request(`http://localhost${item.url}`))).arrayBuffer())).toEqual(png);
  });

  it.each(["", "../2026-09-10", "2026/09/10", "2026-9-10", "2026-00-10", "2026-13-10", "2026-09-00", "2026-09-31", "2026-02-29", "2026-09-10T00:00:00Z"])("rejects invalid date %j without writes", async (invalid) => {
    const response = await post(invalid);
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "Invalid diary date" });
    expect(await readdir(root)).toEqual([]);
  });

  it("rejects malformed bodies, missing fields, and non-file uploads without writes", async () => {
    for (const headers of [undefined, { "content-type": "multipart/form-data; boundary=broken" }]) {
      const response = await POST(new Request("http://localhost/api/diary/media", { method: "POST", headers, body: "bad" }));
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ error: "Expected multipart/form-data" });
    }
    for (const kind of ["missing date", "file date", "missing file", "string file"]) {
      const form = new FormData();
      if (kind !== "missing date") form.set("date", kind === "file date" ? new Blob([date]) : date);
      if (kind !== "missing file") form.set("file", kind === "string file" ? "not a file" : new Blob([png], { type: "image/png" }));
      expect((await POST(new Request("http://localhost/api/diary/media", { method: "POST", body: form }))).status).toBe(400);
    }
    expect(await readdir(root)).toEqual([]);
  });

  it.each(["image/svg+xml", "text/html", "application/octet-stream", "image/avif", ""])("rejects MIME %j without writes", async (type) => {
    expect((await post(date, "fake.png", type)).status).toBe(400);
    expect(await readdir(root)).toEqual([]);
  });

  it("rejects empty and oversized files, accepts exactly 10MB", async () => {
    expect((await post(date, "empty.png", "image/png", new Uint8Array())).status).toBe(400);
    expect((await post(date, "large.png", "image/png", new Uint8Array(MAX_PHOTO_BYTES + 1))).status).toBe(400);
    expect(await readdir(root)).toEqual([]);
    expect((await post(date, "max.png", "image/png", new Uint8Array(MAX_PHOTO_BYTES))).status).toBe(200);
  });

  it.each([
    ["image/jpeg", ".jpg"], ["image/png", ".png"], ["image/webp", ".webp"],
    ["image/gif", ".gif"], ["image/heic", ".heic"], ["image/heif", ".heif"],
  ])("uses MIME %s for the extension and sanitizes uploaded names", async (type, ext) => {
    const response = await post(date, "../../evil]]|#<script>.svg", type);
    expect(response.status).toBe(200);
    const item = await response.json();
    expect(item.name).toMatch(/^[a-zA-Z0-9_-]+\.[a-z]+$/);
    expect(path.extname(item.name)).toBe(ext);
    expect(item.path).toBe(`Personal/Attachments/Diary/2026/09/${item.name}`);
  });

  it.each(["Personal", "Personal/Attachments", "Personal/Attachments/Diary", "Personal/Attachments/Diary/2026", "Personal/Attachments/Diary/2026/09"])("rejects uploads through symlinked parent %s", async (parent) => {
    const outside = path.join(temp, "outside");
    await mkdir(outside);
    await mkdir(path.dirname(path.join(root, parent)), { recursive: true });
    await symlink(outside, path.join(root, parent));
    const before = await readdir(root, { recursive: true });
    const response = await post();
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: "Unsafe attachment directory" });
    expect(await readdir(outside)).toEqual([]);
    expect(await readdir(root, { recursive: true })).toEqual(before);
  });

  it("rejects a non-directory parent without overwriting it", async () => {
    await writeFile(path.join(root, "Personal"), "keep");
    expect((await post()).status).toBe(403);
    expect(await readFile(path.join(root, "Personal"), "utf8")).toBe("keep");
  });
});
