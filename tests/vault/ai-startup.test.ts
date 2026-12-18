import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { initializeCurrentVaultAi } from "@/lib/vault/ai-startup";
import * as setup from "@/lib/vault/ai-setup";
import { beginVaultSwitch, vaultContext } from "@/lib/agent/vault-context";
import { PUT } from "@/app/api/settings/vault/route";

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "ai-startup-"));
  vi.stubEnv("APP_DB_PATH", path.join(dir, "app.db"));
  vi.stubEnv("DATABASE_PATH", path.join(dir, "index.db"));
  vi.stubEnv("VAULT_PATH", dir);
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await rm(dir, { recursive: true, force: true });
});

it("startup failure releases admission so same-path save can repair an uninitialized vault", async () => {
  vi.spyOn(setup, "reconcileVaultAi").mockRejectedValueOnce(new Error("setup interrupted"));
  await initializeCurrentVaultAi();
  const response = await PUT(new Request("http://localhost/api/settings/vault", {
    method: "PUT", body: JSON.stringify({ path: dir }),
  }));
  expect(response.status, JSON.stringify(await response.json())).toBe(200);
  expect(vaultContext(process.env.APP_DB_PATH!).switching).toBe(false);
});

it("a rejected startup must not release another switch", async () => {
  beginVaultSwitch(process.env.APP_DB_PATH!);
  await initializeCurrentVaultAi();
  expect(vaultContext(process.env.APP_DB_PATH!).switching).toBe(true);
});

it("initializes a missing default context without leaving busy behind", async () => {
  await initializeCurrentVaultAi();
  expect(vaultContext(process.env.APP_DB_PATH!)).toMatchObject({ ready: true, switching: false, root: dir });
});

it("本地镜像已有 AI 文件时正常就绪", async () => {
  await setup.reconcileVaultAi(dir);
  vi.stubEnv("VAULT_MIRROR_MODE", "1");
  await initializeCurrentVaultAi();
  expect(vaultContext(process.env.APP_DB_PATH!)).toMatchObject({ ready: true, root: dir });
});

it("本地镜像缺失 AI 文件时自动初始化并就绪", async () => {
  vi.stubEnv("VAULT_MIRROR_MODE", "1");
  await initializeCurrentVaultAi();
  expect(vaultContext(process.env.APP_DB_PATH!)).toMatchObject({ ready: true, root: dir });
});
