import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createAIRuntime, type AIRuntimeDeps } from "@/lib/agent/ai-runtime";
import { setProfileValue } from "@/lib/settings/profile";
import { ensureDefaultWorkspace } from "../../server/dsh-plugin/core.mjs";

const { spawn, connect } = vi.hoisted(() => ({ spawn: vi.fn(), connect: vi.fn() }));
vi.mock("../../server/dsh-runtime.mjs", () => ({}));
vi.mock("node:child_process", () => ({ spawn }));
vi.mock("node:net", () => ({ default: { connect } }));

function fakeRuntime(dshHome: string) {
  const spawnRuntime = vi.fn<AIRuntimeDeps["spawnRuntime"]>(() => ({ pid: 4242, onExit: () => {} }));
  const deps: AIRuntimeDeps = {
    env: {
      NODE_ENV: "development",
      AGENT_BACKEND: "dsh",
      DSH_HOME: dshHome,
      DSH_INTERNAL_SECRET: "x",
      AUTH_SECRET: "y",
    },
    aiEnabled: () => true,
    portOpen: async () => false,
    portOwnerPid: async () => null,
    cmdlineOf: () => null,
    healthz: async () => true,
    spawnRuntime,
    killGroup: async () => {},
    killGroupSync: () => {},
    onParentExit: () => {},
    now: () => Date.now(),
    sleep: async () => {},
  };
  return { runtime: createAIRuntime(deps), spawnRuntime };
}

let dir: string;
beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  dir = mkdtempSync(path.join(tmpdir(), "dsh-default-"));
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("AGENT_BACKEND", "dsh");
  vi.stubEnv("APP_DB_PATH", path.join(dir, "app.db"));
  vi.stubEnv("VAULT_PATH", "./fallback-vault");
  vi.stubEnv("DSH_HOME", path.join(dir, "dsh"));
  vi.stubEnv("WORKASIS_LOCAL_VAULT_WORKSPACE", "0");
  spawn.mockReset().mockReturnValue({ unref() {} });
  const socket = {
    setTimeout() {}, end() {}, destroy() {},
    once(event: string, callback: () => void) {
      if (event === "error") callback();
      return socket;
    },
  };
  connect.mockReset().mockReturnValue(socket);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

it("launches in an independent runtime directory, never the saved vault", async () => {
  const vault = path.join(dir, "personal notes");
  setProfileValue(process.env.APP_DB_PATH!, "vaultPath", vault);
  const { runtime, spawnRuntime } = fakeRuntime(path.join(dir, "dsh"));
  await runtime.ensure();
  expect(spawnRuntime.mock.calls[0]?.[0]?.env).toMatchObject({
    DSH_WORKSPACE: path.join(dir, "dsh/runtime"),
    WORKASIS_DEFAULT_WORKSPACE: path.join(dir, "dsh/runtime"),
    DSH_HOME: path.join(dir, "dsh"),
    WORKASIS_LOCAL_VAULT_WORKSPACE: "1",
  });
});

it("ignores the vault fallback when selecting the runtime directory", async () => {
  const { runtime, spawnRuntime } = fakeRuntime(path.join(dir, "dsh"));
  await runtime.ensure();
  expect(spawnRuntime.mock.calls[0]?.[0]?.env.DSH_WORKSPACE).toBe(path.join(dir, "dsh/runtime"));
});

it("dev launcher sets an independent runtime cwd even with old workspace environment values", async () => {
  vi.stubEnv("DSH_WORKSPACE", "/old-vault");
  vi.stubEnv("WORKASIS_DEFAULT_WORKSPACE", "/old-vault");
  await import("../../scripts/dev-dsh");
  expect(process.env.DSH_WORKSPACE).toBe(path.join(dir, "dsh/runtime"));
  expect(process.env.WORKASIS_DEFAULT_WORKSPACE).toBe(path.join(dir, "dsh/runtime"));
  expect(process.env.WORKASIS_LOCAL_VAULT_WORKSPACE).toBe("1");
});

it("registers the default only while the workspace registry is empty", async () => {
  const entries: { path: string }[] = [];
  const registry = {
    list: () => entries,
    create: async (folder: string) => { entries.push({ path: folder }); },
  };
  await ensureDefaultWorkspace(registry, "/personal/notes");
  expect(entries).toEqual([{ path: "/personal/notes" }]);
  await ensureDefaultWorkspace(registry, "/changed/data-location");
  expect(entries).toEqual([{ path: "/personal/notes" }]);
});

it("preserves a manually selected workspace", async () => {
  const entries = [{ path: "/manual/project" }];
  await ensureDefaultWorkspace({
    list: () => entries,
    create: async (folder: string) => { entries.push({ path: folder }); },
  }, "/personal/notes");
  expect(entries).toEqual([{ path: "/manual/project" }]);
});

it("does not seed environments without an explicit WorkAsis default", async () => {
  const entries: { path: string }[] = [];
  await ensureDefaultWorkspace({
    list: () => entries,
    create: async (folder: string) => { entries.push({ path: folder }); },
  }, undefined);
  expect(entries).toEqual([]);
});
