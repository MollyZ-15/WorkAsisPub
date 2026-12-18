import * as fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { createHash } from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { migrateVault } from "../../lib/vault/migrate";

vi.mock("node:fs/promises", { spy: true });

let parent: string;
let root: string;
beforeEach(async () => {
  parent = await fs.mkdtemp(
    path.join(await fs.realpath(os.tmpdir()), "vault-migration-test-"),
  );
  root = path.join(parent, "vault");
  await fs.mkdir(root);
});
afterEach(async () => {
  vi.restoreAllMocks();
  await fs.rm(parent, { recursive: true, force: true });
});
async function put(name: string, text: string | Buffer) {
  await fs.mkdir(path.dirname(path.join(root, name)), { recursive: true });
  await fs.writeFile(path.join(root, name), text);
}
const block =
  "<!-- workasis:review:start -->\r\n# Review\r\n<!-- workasis:review:end -->";

it("rebases relative inline, wiki, and reference-definition targets from original document paths", async () => {
  await put(
    "Daily/2026-09-01.md",
    [
      "[next](2026-10-01.md#Heading)",
      "[[./2026-10-01#Heading|Next]]",
      "[plan](../Personal/Plans/2026-09.md)",
      "![photo][p]",
      "",
      '[p]: <../Personal/Attachments/2026-09/my photo.png> "Photo"',
      "[local](#Heading) https://example.com/page",
      "`[example](../unchanged.md)`",
    ].join("\n"),
  );
  await put("Daily/2026-10-01.md", "# Heading");
  await put("Personal/Attachments/2026-09/my photo.png", "photo");
  const inner =
    '\n[day](../../Daily/2026-09-01.md)\n[[../Attachments/2026-09/my photo.png|Photo]]\n[plan](2026-08.md)\n[photo][p]\n\n[p]: ../Attachments/2026-09/my%20photo.png "Title"\n';
  await put(
    "Personal/Plans/2026-09.md",
    `before\n<!-- workasis:review:start -->${inner}<!-- workasis:review:end -->\nafter`,
  );
  await put("Personal/Plans/2026-08.md", "plan");
  await put(
    "notes/index.md",
    "[day](../Daily/2026-09-01.md)\n[[../Daily/2026-10-01]]",
  );
  await migrateVault(root, { apply: true });
  expect(
    await fs.readFile(path.join(root, "Daily/2026/09/2026-09-01.md"), "utf8"),
  ).toBe(
    [
      "[next](../10/2026-10-01.md#Heading)",
      "[[../10/2026-10-01#Heading|Next]]",
      "[plan](../../../Personal/Plans/2026-09.md)",
      "![photo][p]",
      "",
      '[p]: <../../../Personal/Attachments/Habits/2026/09/my photo.png> "Photo"',
      "[local](#Heading) https://example.com/page",
      "`[example](../unchanged.md)`",
    ].join("\n"),
  );
  expect(
    await fs.readFile(
      path.join(root, "Personal/Reviews/2026/09/2026-09.md"),
      "utf8",
    ),
  ).toBe(
    '\n[day](../../../../Daily/2026/09/2026-09-01.md)\n[[../../../Attachments/Habits/2026/09/my photo.png|Photo]]\n[plan](../../../Plans/2026-08.md)\n[photo][p]\n\n[p]: ../../../Attachments/Habits/2026/09/my%20photo.png "Title"\n',
  );
  expect(
    await fs.readFile(path.join(root, "Personal/Plans/2026-09.md"), "utf8"),
  ).toBe("before\n\nafter");
  expect(await fs.readFile(path.join(root, "notes/index.md"), "utf8")).toBe(
    "[day](../Daily/2026/09/2026-09-01.md)\n[[../Daily/2026/10/2026-10-01]]",
  );
  expect((await migrateVault(root)).writes).toEqual([]);
});

it.each([
  "[use][p]\n<!-- workasis:review:start -->\n[p]: other.md\n<!-- workasis:review:end -->",
  "[p]: other.md\n<!-- workasis:review:start -->\n[use][p]\n<!-- workasis:review:end -->",
  "<!-- workasis:review:start -->\n[local](#Plan)\n<!-- workasis:review:end -->",
  "<!-- workasis:review:start -->\n[[#Plan]]\n<!-- workasis:review:end -->",
])(
  "rejects ambiguous extraction links before backup or mutation",
  async (text) => {
    await put("Personal/Plans/2026-09.md", text);
    await expect(migrateVault(root, { apply: true })).rejects.toThrow(
      /reference/i,
    );
    expect(await fs.readdir(parent)).toEqual(["vault"]);
    expect(
      await fs.readFile(path.join(root, "Personal/Plans/2026-09.md"), "utf8"),
    ).toBe(text);
  },
);

it("rebases annual review links and preserves URL suffixes and Markdown titles", async () => {
  await put(
    "Personal/Plans/2026.md",
    '<!-- workasis:review:start -->\n[plan](./2026-09.md?view=1#Heading "Title")\n<!-- workasis:review:end -->',
  );
  await put("Personal/Plans/2026-09.md", "plan");
  await migrateVault(root, { apply: true });
  expect(
    await fs.readFile(path.join(root, "Personal/Reviews/2026/2026.md"), "utf8"),
  ).toBe('\n[plan](../../Plans/2026-09.md?view=1#Heading "Title")\n');
});

it("rejects unsupported affected escaped Markdown destinations during preflight", async () => {
  const original = String.raw`[note](../notes/a\(b\).md)`;
  await put("Daily/2026-09-01.md", original);
  await expect(migrateVault(root, { apply: true })).rejects.toThrow(
    "Unsupported relative Markdown syntax",
  );
  expect(await fs.readdir(parent)).toEqual(["vault"]);
  expect(
    await fs.readFile(path.join(root, "Daily/2026-09-01.md"), "utf8"),
  ).toBe(original);
});

it("previews without changing files or creating a backup; applies all layouts and is idempotent", async () => {
  await put(
    "Daily/2026-09-01.md",
    "# Day\n![[Personal/Attachments/2026-09/my photo.png]]",
  );
  await put(
    "Personal/Attachments/2026-09/my photo.png",
    Buffer.from([0, 255, 1]),
  );
  const before = "---\r\nx: y\r\n---\r\n# Plan\r\n## Review\r\n";
  for (const id of ["2026", "2026-09", "2026-09-W2"])
    await put(`Personal/Plans/${id}.md`, before + block + "\r\ntrailing");
  await put(
    "Personal/Plans/2026-08.md",
    "<!-- workasis:review:start --> \n<!-- workasis:review:end -->",
  );
  await put("Personal/Reviews/2025/2025.md", "# Already plain\n");
  await put(
    "index.md",
    "[[Daily/2026-09-01#Day|label]] [day](Daily/2026-09-01.md)\n![photo](Personal/Attachments/2026-09/my%20photo.png)\n[[Personal/Plans/2026-09]] https://example.com/Daily/2026-09-01.md Daily/2026-09-01.md.bak",
  );
  await put(".hidden", "hidden");
  const preview = await migrateVault(root);
  expect(preview.applied).toBe(false);
  expect(await fs.readdir(parent)).toEqual(["vault"]);
  expect(
    await fs.readFile(path.join(root, "Personal/Plans/2026.md"), "utf8"),
  ).toContain(block);
  const result = await migrateVault(root, { apply: true });
  expect(result.applied).toBe(true);
  expect(path.dirname(result.backup!)).toBe(parent);
  for (const id of ["2026", "2026-09", "2026-09-W2"]) {
    expect(
      await fs.readFile(path.join(root, `Personal/Plans/${id}.md`), "utf8"),
    ).toBe(before + "\r\ntrailing");
    expect(
      await fs.readFile(
        path.join(
          root,
          `Personal/Reviews/2026/${id === "2026" ? "" : "09/"}${id}.md`,
        ),
        "utf8",
      ),
    ).toBe("\r\n# Review\r\n");
  }
  expect(
    await fs.readFile(path.join(root, "Personal/Reviews/2025/2025.md"), "utf8"),
  ).toBe("# Already plain\n");
  expect(await fs.readFile(path.join(root, "index.md"), "utf8")).toBe(
    "[[Daily/2026/09/2026-09-01#Day|label]] [day](Daily/2026/09/2026-09-01.md)\n![photo](Personal/Attachments/Habits/2026/09/my%20photo.png)\n[[Personal/Plans/2026-09]] https://example.com/Daily/2026-09-01.md Daily/2026-09-01.md.bak",
  );
  const manifest = JSON.parse(
    await fs.readFile(path.join(result.backup!, "manifest.json"), "utf8"),
  );
  expect(manifest.status).toBe("complete");
  for (const file of manifest.files) {
    const data = await fs.readFile(
      path.join(result.backup!, "vault", file.path),
    );
    expect(data.length).toBe(file.bytes);
    expect(createHash("sha256").update(data).digest("hex")).toBe(file.sha256);
  }
  expect(await migrateVault(root, { apply: true })).toMatchObject({
    applied: false,
    writes: [],
    backup: null,
  });
});

it.each([
  "Daily/2026/09/2026-09-01.md",
  "Daily/2026",
  "Personal/Reviews/2026/09/2026-09.md",
  "Personal/Attachments/Habits/2026/09/a.png",
])("rejects conflict %s before any mutation", async (destination) => {
  await put("Daily/2026-09-01.md", "day");
  await put("Personal/Plans/2026-09.md", block);
  await put("Personal/Attachments/2026-09/a.png", "binary");
  await put(destination, "existing");
  await expect(migrateVault(root, { apply: true })).rejects.toThrow(/conflict/);
  expect(await fs.readdir(parent)).toEqual(["vault"]);
  expect(
    await fs.readFile(path.join(root, "Daily/2026-09-01.md"), "utf8"),
  ).toBe("day");
});

it("rejects symlinks inside and at the vault root", async () => {
  await fs.symlink(parent, path.join(root, "escape"));
  await expect(migrateVault(root, { apply: true })).rejects.toThrow(
    "Symlink refused",
  );
  await fs.symlink(root, path.join(parent, "alias"));
  await expect(migrateVault(path.join(parent, "alias"))).rejects.toThrow(
    "Symlink refused",
  );
});

it.each(["<!-- workasis:review:start -->broken", block + block])(
  "rejects malformed blocks without backup",
  async (text) => {
    await put("Personal/Plans/2026-09.md", text);
    await expect(migrateVault(root, { apply: true })).rejects.toThrow(
      "Malformed review markers",
    );
    expect(await fs.readdir(parent)).toEqual(["vault"]);
  },
);

it("retains a verified full backup on write failure, restorable without leftover new files", async () => {
  await put("Daily/2026-09-01.md", "original");
  const { writeFile: write } =
    await vi.importActual<typeof fs>("node:fs/promises");
  vi.spyOn(fs, "writeFile").mockImplementation(async (...args) => {
    if (String(args[0]) === path.join(root, "Daily/2026/09/2026-09-01.md"))
      throw new Error("disk failure");
    return write(...args);
  });
  await expect(migrateVault(root, { apply: true })).rejects.toThrow(
    "restore from",
  );
  vi.restoreAllMocks();
  const backup = (await fs.readdir(parent)).find((name) =>
    name.startsWith("vault.backup-"),
  )!;
  expect(
    JSON.parse(
      await fs.readFile(path.join(parent, backup, "manifest.json"), "utf8"),
    ).status,
  ).toBe("backed-up");
  await fs.rename(root, path.join(parent, "failed"));
  await fs.cp(path.join(parent, backup, "vault"), root, { recursive: true });
  expect(
    await fs.readFile(path.join(root, "Daily/2026-09-01.md"), "utf8"),
  ).toBe("original");
  expect(await fs.readdir(path.join(root, "Daily"))).toEqual(["2026-09-01.md"]);
});
