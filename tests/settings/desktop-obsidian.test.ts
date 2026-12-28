import { describe, expect, it, vi, afterEach } from "vitest";
import { mkdtemp, mkdir, writeFile, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { POST } from "@/app/api/settings/vault/obsidian/route";

const fixture = vi.hoisted(() => ({ root: "" }));
vi.mock("@/lib/env", () => ({ vaultPath: () => fixture.root }));

const dirs: string[] = [];
afterEach(async () => {
  vi.unstubAllEnvs();
  fixture.root = "";
  await Promise.all(dirs.splice(0).map(dir => rm(dir, { recursive: true, force: true })));
});

async function setup() {
  const base = await mkdtemp(path.join(os.tmpdir(), "workasis-obsidian-"));
  dirs.push(base);
  fixture.root = path.join(base, "WorkAsisPub", "vault");
  await mkdir(fixture.root, { recursive: true });
  const home = path.join(base, "home");
  await mkdir(home);
  vi.stubEnv("WORKASIS_DESKTOP", "1");
  vi.stubEnv("APPDATA", home);
  vi.stubEnv("XDG_CONFIG_HOME", home);
  // On macOS the platform uses HOME/Library/Application Support.
  vi.stubEnv("HOME", home);
  const config = process.platform === "darwin"
    ? path.join(home, "Library", "Application Support", "obsidian", "obsidian.json")
    : path.join(home, "obsidian", "obsidian.json");
  await mkdir(path.dirname(config), { recursive: true });
  return { base, config };
}

describe("desktop Obsidian button API", () => {
  it("does not launch a missing or same-name vault; asks to register the exact current directory", async () => {
    const { base, config } = await setup();
    const original = JSON.stringify({ vaults: { "123456789abcdef0": { path: path.join(base, "unrelated", "vault") } } });
    await writeFile(config, original);
    const res = await POST();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "registration_required", reason: "not_registered" });
    expect(await readFile(config, "utf8")).toBe(original);
  });

  it("selects the unique registered ID for the current directory, without rewriting the registry", async () => {
    const { base, config } = await setup();
    const original = JSON.stringify({ vaults: {
      "123456789abcdef0": { path: path.join(base, "unrelated", "vault"), ts: 100 },
      "abcdef0123456789": { path: fixture.root + path.sep, ts: 50 },
    } });
    await writeFile(config, original);
    const res = await POST();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "registered", vaultId: "abcdef0123456789", uri: "obsidian://open?vault=abcdef0123456789" });
    expect(await readFile(config, "utf8")).toBe(original);
  });

  it("reports unavailable registry on first launch, instead of guessing a name", async () => {
    await setup();
    expect(await (await POST()).json()).toEqual({ status: "registration_required", reason: "registry_missing" });
  });

  it("reports damaged registry and never rewrites it", async () => {
    const { config } = await setup();
    await writeFile(config, "{invalid");
    expect(await (await POST()).json()).toEqual({ status: "registration_required", reason: "registry_unreadable" });
    expect(await readFile(config, "utf8")).toBe("{invalid");
  });
});

import { resolveRegisteredObsidianVault, obsidianRegistryPath } from "@/lib/settings/desktop-obsidian";
import { GET as getVaultName } from "@/app/api/vault-name/route";
import { obsidianUriForVault } from "@/lib/settings/obsidian-uri";
import { DesktopObsidianSetup } from "@/components/settings/VaultCard";
import { renderToStaticMarkup } from "react-dom/server";
import React from "react";
import { createRequire } from "node:module";
const { isObsidianOpen } = createRequire(import.meta.url)("../../desktop/electron/local-origin.cjs");

describe("Windows registry matching", () => {
  it("matches normalized drive paths case-insensitively and handles duplicate basenames", () => {
    const target = String.raw`C:\Users\demo\AppData\Local\WorkAsisPub\vault`;
    const registry = { vaults: {
      "1111111111111111": { path: String.raw`D:\Other\vault` },
      "2222222222222222": { path: "c:/users/demo/AppData/Local/WorkAsisPub/vault/" },
    } };
    expect(resolveRegisteredObsidianVault(target, registry, "win32")).toMatchObject({ status: "registered", vaultId: "2222222222222222" });
    expect(resolveRegisteredObsidianVault(String.raw`C:\different\vault`, registry, "win32")).toEqual({ status: "registration_required", reason: "not_registered" });
  });
  it("uses the user's Windows roaming AppData; paths with spaces and Chinese work", () => {
    const appdata = String.raw`C:\Users\示例 用户\AppData\Roaming`;
    expect(obsidianRegistryPath("win32", { APPDATA: appdata })).toBe(appdata + String.raw`\obsidian\obsidian.json`);
    const folder = String.raw`D:\工作 笔记\个人`;
    const registry = { vaults: { "0123456789abcdef": { path: folder } } };
    expect(resolveRegisteredObsidianVault(folder + "\\", registry, "win32")).toMatchObject({ vaultId: "0123456789abcdef" });
  });
  it("matches extended Windows UNC/drive prefixes correctly, rejects drive-relative or ambiguous matches", () => {
    const registry = { vaults: { "0123456789abcdef": { path: String.raw`\\?\C:\demo\vault` } } };
    expect(resolveRegisteredObsidianVault(String.raw`C:\demo\vault`, registry, "win32")).toMatchObject({ vaultId: "0123456789abcdef" });
    expect(resolveRegisteredObsidianVault(String.raw`\demo\vault`, registry, "win32")).toMatchObject({ status: "registration_required" });
    const unc = { vaults: { "0123456789abcdef": { path: String.raw`\\?\UNC\SERVER\share\vault` } } };
    expect(resolveRegisteredObsidianVault(String.raw`\\server\share\vault`, unc, "win32")).toMatchObject({ vaultId: "0123456789abcdef" });
    registry.vaults["1111111111111111" as keyof typeof registry.vaults] = { path: String.raw`C:\demo\vault` };
    expect(resolveRegisteredObsidianVault(String.raw`C:\demo\vault`, registry, "win32")).toEqual({ status: "registration_required", reason: "ambiguous" });
  });
});

describe("desktop Obsidian note links", () => {
  it("withholds unmatched links, immediately recognizes manual registration, and preserves browser name semantics", async () => {
    const { config } = await setup();
    const unregistered = await (await getVaultName()).json();
    expect(unregistered).toEqual({ name: "vault", obsidianVaultId: null });
    expect(obsidianUriForVault(unregistered, "Work/中文 文件.md#^note")).toBeNull();
    await writeFile(config, JSON.stringify({ vaults: { "abcdef0123456789": { path: fixture.root } } }));
    const registered = await (await getVaultName()).json();
    expect(registered).toEqual({ name: "vault", obsidianVaultId: "abcdef0123456789" });
    expect(obsidianUriForVault(registered, "Work/中文 文件.md#^note")).toBe("obsidian://open?vault=abcdef0123456789&file=" + encodeURIComponent("Work/中文 文件.md#^note"));
    vi.stubEnv("WORKASIS_DESKTOP", "");
    const browser = await (await getVaultName()).json();
    expect(browser).toEqual({ name: "vault" });
    expect(obsidianUriForVault(browser)).toBe("obsidian://open?vault=vault");
  });
});

describe("desktop first-run instructions and native launch boundary", () => {
  it("shows the exact copyable folder and manager controls rather than a guessed name", () => {
    const folder = String.raw`C:\Users\demo\AppData\Local\WorkAsisPub\vault`;
    const html = renderToStaticMarkup(React.createElement(DesktopObsidianSetup, { path: folder, reason: "not_registered" }));
    expect(html).toContain(folder);
    expect(html).toContain("打开文件夹作为仓库");
    expect(html).toContain("复制目录");
    expect(html).toContain("打开 Obsidian 仓库管理器");
  });
  it("allows supported open and argument-free manager URIs only", () => {
    expect(isObsidianOpen("obsidian://open?vault=abcdef0123456789")).toBe(true);
    expect(isObsidianOpen("obsidian://choose-vault")).toBe(true);
    expect(isObsidianOpen("obsidian://choose-vault/")).toBe(true);
    for (const url of [
      "obsidian://choose-vault?path=other",
      "obsidian://choose-vault#other",
      "obsidian://choose-vault/other",
      "obsidian://other",
      "obsidian://new?vault=test",
      "obsidian://user@choose-vault",
      "obsidian://choose-vault:9999",
      "https://choose-vault",
    ]) expect(isObsidianOpen(url)).toBe(false);
  });
});
