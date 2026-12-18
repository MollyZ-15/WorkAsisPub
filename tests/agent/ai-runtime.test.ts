import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createAIRuntime, type AIRuntimeDeps, type RuntimeChild } from "@/lib/agent/ai-runtime";

let dir: string;
let dshHome: string;
let clock: number;

interface FakeControls {
  portOpen: boolean;
  ownerPid: number | null;
  cmdline: string | null;
  healthz: boolean;
  aiEnabled: boolean;
  autoExit: number | null;
  spawn: Mock<AIRuntimeDeps["spawnRuntime"]>;
  killGroup: Mock<(pid: number) => Promise<void>>;
  killGroupSync: Mock<(pid: number) => void>;
  reapHooks: Array<() => void>;
  exitCbs: Array<(code: number | null) => void>;
}

function fingerprint(secret: string, auth: string): string {
  return createHash("sha256").update(`${secret}|${auth}`).digest("hex");
}

function installedDshVersion(): string {
  const pkg = JSON.parse(readFileSync(
    path.join(process.cwd(), "node_modules", "@deepseek-ai", "dsh", "package.json"), "utf8",
  )) as { version: string };
  return pkg.version;
}

function writeFingerprint(pid: number, secret: string, auth: string, version = installedDshVersion()): void {
  mkdirSync(dshHome, { recursive: true });
  writeFileSync(path.join(dshHome, "runtime.json"), JSON.stringify({
    pid,
    startedAt: new Date().toISOString(),
    owner: "test",
    secretFingerprint: fingerprint(secret, auth),
    dshVersion: version,
  }));
}

function makeRuntime(overrides: Partial<FakeControls> = {}, env: Record<string, string> = {}) {
  const controls: FakeControls = {
    portOpen: false,
    ownerPid: null,
    cmdline: null,
    healthz: true,
    aiEnabled: true,
    autoExit: null,
    spawn: vi.fn<AIRuntimeDeps["spawnRuntime"]>(() => {
      const child: RuntimeChild = {
        pid: 4242,
        onExit(cb) {
          controls.exitCbs.push(cb);
          if (controls.autoExit !== null) cb(controls.autoExit);
        },
      };
      return child;
    }),
    killGroup: vi.fn<(pid: number) => Promise<void>>(async () => {}),
    killGroupSync: vi.fn<(pid: number) => void>(() => {}),
    reapHooks: [],
    exitCbs: [],
    ...overrides,
  };
  const deps: AIRuntimeDeps = {
    env: {
      NODE_ENV: "development",
      AGENT_BACKEND: "dsh",
      DSH_HOME: dshHome,
      DSH_INTERNAL_SECRET: "internal-x",
      AUTH_SECRET: "auth-y",
      PORT: "3000",
      ...env,
    },
    aiEnabled: () => controls.aiEnabled,
    portOpen: async () => controls.portOpen,
    portOwnerPid: async () => controls.ownerPid,
    cmdlineOf: () => controls.cmdline,
    healthz: async () => controls.healthz,
    spawnRuntime: controls.spawn,
    killGroup: controls.killGroup,
    killGroupSync: controls.killGroupSync,
    onParentExit: (reap) => {
      controls.reapHooks.push(reap);
    },
    now: () => clock,
    sleep: async (ms) => {
      clock += ms;
    },
  };
  return { runtime: createAIRuntime(deps), controls };
}

beforeEach(() => {
  clock = 1_000_000;
  dir = mkdtempSync(path.join(tmpdir(), "ai-runtime-"));
  dshHome = path.join(dir, "dsh");
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("门槛", () => {
  it("AI 开关关闭时返回 off,绝不 spawn", async () => {
    const { runtime, controls } = makeRuntime({ aiEnabled: false });
    expect(await runtime.ensure()).toEqual({ status: "off" });
    expect(controls.spawn).not.toHaveBeenCalled();
  });

  it("AGENT_BACKEND 非 dsh 时返回 off,绝不 spawn", async () => {
    const { runtime, controls } = makeRuntime({}, { AGENT_BACKEND: "mock" });
    expect(await runtime.ensure()).toEqual({ status: "off" });
    expect(controls.spawn).not.toHaveBeenCalled();
  });

  it("DSH_PROXY_URL 显式设置 = 外部模式,只探测不 spawn", async () => {
    const env = { DSH_PROXY_URL: "http://127.0.0.1:9999" };
    const healthy = makeRuntime({ healthz: true }, env);
    expect(await healthy.runtime.ensure()).toEqual({ status: "external", healthy: true });
    expect(healthy.controls.spawn).not.toHaveBeenCalled();
    const sick = makeRuntime({ healthz: false }, env);
    expect(await sick.runtime.ensure()).toEqual({ status: "external", healthy: false });
    expect(sick.controls.spawn).not.toHaveBeenCalled();
  });
});

describe("冷启动", () => {
  it("端口空闲时 spawn 子进程并就绪,注入独立运行时目录与 owner", async () => {
    const { runtime, controls } = makeRuntime();
    const state = await runtime.ensure();
    expect(state.status).toBe("ready");
    expect(controls.spawn).toHaveBeenCalledTimes(1);
    const opts = controls.spawn.mock.calls[0]?.[0] as { env: NodeJS.ProcessEnv; logPath: string };
    expect(opts.env).toMatchObject({
      DSH_HOME: dshHome,
      DSH_WORKSPACE: path.join(dshHome, "runtime"),
      WORKASIS_DEFAULT_WORKSPACE: path.join(dshHome, "runtime"),
      WORKASIS_LOCAL_VAULT_WORKSPACE: "1",
      WORKASIS_RUNTIME_OWNER: "next-dev",
    });
    expect(opts.logPath).toBe(path.join(dshHome, "local.log"));
  });

  it("就绪后注册父进程退出收尸钩子", async () => {
    const { runtime, controls } = makeRuntime();
    await runtime.ensure();
    expect(controls.reapHooks).toHaveLength(1);
    controls.reapHooks[0]?.();
    expect(controls.killGroupSync).toHaveBeenCalledWith(4242);
  });
});

describe("占用者判定(指纹矩阵)", () => {
  it("指纹匹配且健康 → 认领,不 spawn 不收割", async () => {
    writeFingerprint(777, "internal-x", "auth-y");
    const { runtime, controls } = makeRuntime({
      portOpen: true,
      ownerPid: 777,
      cmdline: "node server/dsh-runtime.mjs",
      healthz: true,
    });
    const state = await runtime.ensure();
    expect(state).toMatchObject({ status: "ready", pid: 777 });
    expect(controls.spawn).not.toHaveBeenCalled();
    expect(controls.killGroup).not.toHaveBeenCalled();
  });

  it("指纹匹配但健康检查不过(僵尸)→ 收割重拉", async () => {
    writeFingerprint(777, "internal-x", "auth-y");
    const { runtime, controls } = makeRuntime({
      portOpen: true,
      ownerPid: 777,
      cmdline: "node server/dsh-runtime.mjs",
      healthz: false,
    });
    // healthz 一直 false:收割后 spawn 的子进程也不会就绪 → 超时 dead
    const state = await runtime.ensure();
    expect(controls.killGroup).toHaveBeenCalledWith(777);
    expect(controls.spawn).toHaveBeenCalledTimes(1);
    expect(state.status).toBe("dead");
  });

  it("env 漂移(指纹不符)→ 收割重拉", async () => {
    writeFingerprint(777, "old-secret", "old-auth");
    const { runtime, controls } = makeRuntime({
      portOpen: true,
      ownerPid: 777,
      cmdline: "node server/dsh-runtime.mjs",
    });
    await runtime.ensure();
    expect(controls.killGroup).toHaveBeenCalledWith(777);
    expect(controls.spawn).toHaveBeenCalledTimes(1);
  });

  it("版本漂移(dshVersion 不符)→ 收割重拉", async () => {
    writeFingerprint(777, "internal-x", "auth-y", "0.0.0-old");
    const { runtime, controls } = makeRuntime({
      portOpen: true,
      ownerPid: 777,
      cmdline: "node server/dsh-runtime.mjs",
    });
    await runtime.ensure();
    expect(controls.killGroup).toHaveBeenCalledWith(777);
  });

  it("legacy 自己人(无指纹文件但命令行匹配)→ 收割重拉", async () => {
    const { runtime, controls } = makeRuntime({
      portOpen: true,
      ownerPid: 777,
      cmdline: "node server/dsh-runtime.mjs",
    });
    await runtime.ensure();
    expect(controls.killGroup).toHaveBeenCalledWith(777);
    expect(controls.spawn).toHaveBeenCalledTimes(1);
  });

  it("外人占用(命令行不匹配)→ blocked,绝不杀", async () => {
    const { runtime, controls } = makeRuntime({
      portOpen: true,
      ownerPid: 999,
      cmdline: "python3 -m http.server 3082",
    });
    const state = await runtime.ensure();
    expect(state.status).toBe("blocked");
    expect(controls.killGroup).not.toHaveBeenCalled();
    expect(controls.killGroupSync).not.toHaveBeenCalled();
    expect(controls.spawn).not.toHaveBeenCalled();
  });

  it("无法确认占用者(lsof 失败)→ blocked,绝不杀", async () => {
    const { runtime, controls } = makeRuntime({ portOpen: true, ownerPid: null });
    const state = await runtime.ensure();
    expect(state.status).toBe("blocked");
    expect(controls.killGroup).not.toHaveBeenCalled();
    expect(controls.spawn).not.toHaveBeenCalled();
  });

  it("指纹文件主人已不在(PID 易主)→ 清文件后按占用者判定", async () => {
    writeFingerprint(777, "internal-x", "auth-y");
    const { runtime, controls } = makeRuntime({
      portOpen: true,
      ownerPid: 999,
      cmdline: "python3 -m http.server 3082",
    });
    const state = await runtime.ensure();
    expect(state.status).toBe("blocked");
    expect(controls.killGroup).not.toHaveBeenCalled();
  });
});

describe("单飞 / 退避 / 熔断", () => {
  it("并发 ensure 共享同一次启动", async () => {
    const { runtime, controls } = makeRuntime();
    const [a, b] = await Promise.all([runtime.ensure(), runtime.ensure()]);
    expect(a.status).toBe("ready");
    expect(b.status).toBe("ready");
    expect(controls.spawn).toHaveBeenCalledTimes(1);
  });

  it("失败后 30s 退避期内不再尝试", async () => {
    const { runtime, controls } = makeRuntime({ autoExit: 1 });
    const first = await runtime.ensure();
    expect(first.status).toBe("dead");
    clock += 5_000;
    const second = await runtime.ensure();
    expect(second.status).toBe("dead");
    expect(controls.spawn).toHaveBeenCalledTimes(1);
  });

  it("一小时内 3 次失败触发熔断,retry 复位后可再拉", async () => {
    const { runtime, controls } = makeRuntime({ autoExit: 1 });
    for (let i = 0; i < 3; i++) {
      clock += 31_000;
      const state = await runtime.ensure();
      expect(state.status).toBe("dead");
    }
    expect(controls.spawn).toHaveBeenCalledTimes(3);
    clock += 31_000;
    const fused = await runtime.ensure();
    expect(fused.status).toBe("dead");
    if (fused.status === "dead") expect(fused.error.stage).toBe("circuit-open");
    expect(controls.spawn).toHaveBeenCalledTimes(3);
    controls.autoExit = null;
    const recovered = await runtime.retry();
    expect(recovered.status).toBe("ready");
    expect(controls.spawn).toHaveBeenCalledTimes(4);
  });

  it("子进程超时未就绪 → 杀进程组并报 token-timeout", async () => {
    const { runtime, controls } = makeRuntime({ healthz: false });
    const state = await runtime.ensure();
    expect(state.status).toBe("dead");
    if (state.status === "dead") expect(state.error.stage).toBe("token-timeout");
    expect(controls.killGroupSync).toHaveBeenCalledWith(4242);
  });
});

describe("崩溃惰性重拉", () => {
  it("就绪后子进程崩溃,下次 ensure 重拉", async () => {
    const { runtime, controls } = makeRuntime();
    await runtime.ensure();
    expect(controls.spawn).toHaveBeenCalledTimes(1);
    for (const cb of controls.exitCbs) cb(1);
    clock += 31_000;
    const state = await runtime.ensure();
    expect(state.status).toBe("ready");
    expect(controls.spawn).toHaveBeenCalledTimes(2);
  });

  it("status 纯读:未运行时 stopped,不触发拉起", async () => {
    const { runtime, controls } = makeRuntime();
    expect(await runtime.status()).toEqual({ status: "stopped" });
    expect(controls.spawn).not.toHaveBeenCalled();
  });
});
