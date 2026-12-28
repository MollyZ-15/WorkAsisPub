/**
 * AI 运行时:本机 dsh 进程的唯一所有者(deep module)。
 *
 * 公开 interface 只有三个函数:ensureAIRuntime(幂等单飞拉起)/ aiRuntimeStatus(纯读)/
 * retryAIRuntime(熔断后手动重试)。实现内部负责:spawn、指纹文件认领与收割、
 * 崩溃惰性重拉(30s 退避)、熔断(每小时 3 次自动尝试上限)、父进程退出收尸。
 *
 * 生命周期模型:父子同命 + 指纹兜底。spawn 的 dsh-runtime 是 Next 进程的孩子,
 * 父进程退出经 exit 钩子杀进程组;父进程被 SIGKILL 留下的孤儿,由下次启动时
 * data/dsh/runtime.json 指纹检查认领(健康且指纹匹配)或收割(僵尸/env 漂移/legacy)。
 * 端口被不认识的进程占用一律 blocked 报错,绝不杀外人。
 *
 * DSH_PROXY_URL 显式设置 = 外部模式(docker):只读探测,绝不 spawn。
 * ready 语义 = 认证代理 /healthz 能摸到上游 dsh web;「模型能不能用」
 * 不归本 module 管(见 lib/agent/dsh-native health)。
 */
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import path from "node:path";
import { appDbPath } from "@/lib/env";
import { getAiEnabled } from "@/lib/settings/ai";
import { stopProcessGroup } from "@/server/dsh-process-group.mjs";

export type AIRuntimeErrorStage =
  | "plugin-install"
  | "spawn"
  | "token-timeout"
  | "port-occupied"
  | "upstream-dead"
  | "circuit-open";

export interface AIRuntimeError {
  stage: AIRuntimeErrorStage;
  message: string;
  detail?: string;
  logTail: string[];
}

export type AIRuntimeState =
  | { status: "off" }
  | { status: "external"; healthy: boolean }
  | { status: "stopped" }
  | { status: "starting"; stage: string }
  | { status: "ready"; pid: number; since: string }
  | { status: "dead"; error: AIRuntimeError }
  | { status: "blocked"; error: AIRuntimeError };

export interface RuntimeChild {
  readonly pid: number | undefined;
  onExit(cb: (code: number | null) => void): void;
}

export interface AIRuntimeDeps {
  env: NodeJS.ProcessEnv;
  aiEnabled(): boolean;
  portOpen(port: number): Promise<boolean>;
  portOwnerPid(port: number): Promise<number | null>;
  cmdlineOf(pid: number): string | null;
  healthz(url: string): Promise<boolean>;
  spawnRuntime(opts: {
    command: string;
    args: string[];
    env: NodeJS.ProcessEnv;
    logPath: string;
  }): RuntimeChild;
  killGroup(pid: number): Promise<void>;
  killGroupSync(pid: number): void;
  onParentExit(reap: () => void): void;
  now(): number;
  sleep(ms: number): Promise<void>;
}

export interface AIRuntime {
  ensure(): Promise<AIRuntimeState>;
  status(): Promise<AIRuntimeState>;
  retry(): Promise<AIRuntimeState>;
}

interface RuntimeFingerprint {
  pid: number;
  startedAt: string;
  owner: string;
  secretFingerprint: string;
  dshVersion: string;
}

const BACKOFF_MS = 30_000;
const CIRCUIT_WINDOW_MS = 3_600_000;
const CIRCUIT_LIMIT = 3;
const READY_TIMEOUT_MS = 300_000;

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function readDshVersion(dshBin: string): string {
  try {
    const pkg = JSON.parse(readFileSync(path.join(path.dirname(dshBin), "..", "package.json"), "utf8")) as { version?: string };
    return pkg.version ?? "unknown";
  } catch {
    return "unknown";
  }
}

export function createAIRuntime(deps: AIRuntimeDeps): AIRuntime {
  const root = process.cwd();
  // Runtime state is mounted data, never an asset to include in the server bundle.
  const dshHome = path.resolve(/* turbopackIgnore: true */ deps.env.DSH_HOME ?? path.join(root, "data", "dsh"));
  const proxyPort = Number(deps.env.DSH_PROXY_PORT ?? 3082);
  const externalUrl = deps.env.DSH_PROXY_URL?.replace(/\/$/, "") || null;
  const localHealthz = `http://127.0.0.1:${proxyPort}/healthz`;
  const runtimeJsonPath = path.join(dshHome, "runtime.json");
  const logPath = path.join(dshHome, "local.log");
  const dshBin = path.join(root, "node_modules", "@deepseek-ai", "dsh", "lib", "bin.js");
  const secretFingerprint = createHash("sha256")
    .update(`${deps.env.DSH_INTERNAL_SECRET ?? ""}|${deps.env.AUTH_SECRET ?? ""}`)
    .digest("hex");
  const dshVersion = readDshVersion(dshBin);

  let managed: { pid: number; since: string } | null = null;
  let attempts: number[] = [];
  let lastAttempt = 0;
  let lastFailure: AIRuntimeState | null = null;
  let inFlight: Promise<AIRuntimeState> | null = null;

  function logTail(): string[] {
    try {
      const lines = readFileSync(logPath, "utf8").split("\n").filter((line) => line.trim() !== "");
      return lines.slice(-20);
    } catch {
      return [];
    }
  }

  function readFingerprint(): RuntimeFingerprint | null {
    try {
      if (!existsSync(runtimeJsonPath)) return null;
      const parsed = JSON.parse(readFileSync(runtimeJsonPath, "utf8")) as Partial<RuntimeFingerprint>;
      if (!Number.isSafeInteger(parsed.pid) || typeof parsed.secretFingerprint !== "string") return null;
      return parsed as RuntimeFingerprint;
    } catch {
      return null;
    }
  }

  function removeFingerprint(): void {
    rmSync(runtimeJsonPath, { force: true });
  }

  function attemptsInWindow(): number {
    const cutoff = deps.now() - CIRCUIT_WINDOW_MS;
    return attempts.filter((at) => at >= cutoff).length;
  }

  function desktopReady(value: boolean) {
    if (deps.env.WORKASIS_DESKTOP_DSH !== "1") return;
    const hook = (globalThis as unknown as Record<symbol, ((value: boolean) => void) | undefined>)[Symbol.for("workasis.desktop.dshReady")];
    hook?.(value);
  }

  function fail(error: AIRuntimeError): AIRuntimeState {
    desktopReady(false);
    lastFailure = error.stage === "port-occupied"
      ? { status: "blocked", error }
      : { status: "dead", error };
    return lastFailure;
  }

  function circuitOpen(): AIRuntimeState {
    return fail({
      stage: "circuit-open",
      message: `一小时内自动启动已尝试 ${CIRCUIT_LIMIT} 次均失败,停止自动重试`,
      detail: "在设置页或悬浮球点击「重试」手动拉起",
      logTail: logTail(),
    });
  }

  type Occupant =
    | { kind: "adopt"; pid: number }
    | { kind: "reap"; pid: number }
    | { kind: "blocked"; error: AIRuntimeError };

  async function classifyOccupant(): Promise<Occupant> {
    const holderPid = await deps.portOwnerPid(proxyPort);
    const cmdline = holderPid === null ? null : deps.cmdlineOf(holderPid);
    let fp = readFingerprint();
    if (fp !== null && holderPid !== null && holderPid !== fp.pid) {
      // 指纹文件的主人已不在(文件是上个时代的遗物),占用者另行判定
      removeFingerprint();
      fp = null;
    }
    const isSelf = cmdline !== null && cmdline.includes("dsh-runtime.mjs");
    if (!isSelf) {
      return {
        kind: "blocked",
        error: {
          stage: "port-occupied",
          message: holderPid === null
            ? `${proxyPort} 端口被占用,无法确认占用者,已放弃拉起`
            : `${proxyPort} 端口被 PID ${holderPid} 占用,非 WorkAsis dsh 运行时,已放弃拉起`,
          detail: cmdline === null ? "请手动释放端口后重试" : `占用者命令行: ${cmdline}`,
          logTail: logTail(),
        },
      };
    }
    if (
      fp !== null &&
      holderPid === fp.pid &&
      fp.secretFingerprint === secretFingerprint &&
      fp.dshVersion === dshVersion &&
      (await deps.healthz(localHealthz))
    ) {
      return { kind: "adopt", pid: holderPid };
    }
    // 僵尸(健康检查不过)/ env 或版本漂移(指纹不符)/ legacy(无指纹文件):均为自己人,收割重拉
    return { kind: "reap", pid: holderPid! };
  }

  async function spawnAndWait(): Promise<AIRuntimeState> {
    attempts.push(deps.now());
    lastAttempt = deps.now();
    if (deps.env.WORKASIS_DESKTOP_DSH === "1") {
      for (const value of [deps.env.DSH_INTERNAL_PORT, deps.env.DSH_PROXY_PORT, deps.env.DSH_CONTROL_PORT, deps.env.DSH_DRAIN_PORT]) {
        const port = Number(value);
        if (!Number.isSafeInteger(port) || port < 49152 || port > 65535 || await deps.portOpen(port)) return fail({ stage: "port-occupied", message: "桌面 DSH 专用端口不可用，请重启桌面软件再试", logTail: logTail() });
      }
    }
    const workspace = path.join(dshHome, "runtime");
    mkdirSync(workspace, { recursive: true });
    const port = deps.env.PORT ?? "3000";
    let callbackOrigin = `http://localhost:${port}`;
    if (deps.env.WORKASIS_DESKTOP_DSH === "1") {
      const prepare = (globalThis as unknown as Record<symbol, (() => Promise<string>) | undefined>)[Symbol.for("workasis.desktop.prepareDshCallback")];
      if (!prepare) return fail({ stage: "spawn", message: "桌面 AI 回调入口不可用", logTail: logTail() });
      try { callbackOrigin = await prepare(); }
      catch (error) { return fail({ stage: "spawn", message: `桌面 AI 回调启动失败: ${errorMessage(error)}`, logTail: logTail() }); }
    }
    let child: RuntimeChild;
    try {
      child = deps.spawnRuntime({
        command: process.execPath,
        args: ["server/dsh-runtime.mjs"],
        env: {
          ...deps.env,
          DSH_HOME: dshHome,
          DSH_WORKSPACE: workspace,
          WORKASIS_DEFAULT_WORKSPACE: workspace,
          WORKASIS_LOCAL_VAULT_WORKSPACE: "1",
          AGENT_TOOLS_URL: `${callbackOrigin}/api/internal/agent-tools`,
          AI_POLICY_URL: `${callbackOrigin}/api/internal/ai-policy`,
          WORKASIS_PLUGIN_DIR: path.join(root, "server", "dsh-plugin"),
          DSH_BIN: dshBin,
          WORKASIS_RUNTIME_OWNER: deps.env.WORKASIS_DESKTOP_DSH === "1" ? "electron-desktop" : "next-dev",
          WORKASIS_DSH_VERSION: dshVersion,
        },
        logPath,
      });
    } catch (error) {
      return fail({ stage: "spawn", message: `dsh 运行时拉起失败: ${errorMessage(error)}`, logTail: logTail() });
    }
    const pid = child.pid;
    let exitCode: number | null | undefined;
    if (pid !== undefined) {
      deps.onParentExit(() => { if (exitCode === undefined) deps.killGroupSync(pid); });
    }
    child.onExit((code) => {
      exitCode = code;
      if (managed?.pid === pid) managed = null;
      desktopReady(false);
    });
    const deadline = deps.now() + READY_TIMEOUT_MS;
    while (deps.now() < deadline) {
      if (exitCode !== undefined) {
        const tail = logTail();
        const stage = tail.some((line) => line.includes("插件安装失败")) ? "plugin-install" : "spawn";
        return fail({ stage, message: `dsh 运行时启动后退出(code=${exitCode ?? "?"})`, logTail: tail });
      }
      if (await deps.healthz(localHealthz)) {
        if (deps.env.WORKASIS_DESKTOP_DSH === "1") {
          const fp = readFingerprint();
          if (!fp || fp.pid !== pid || fp.secretFingerprint !== secretFingerprint || fp.dshVersion !== dshVersion) { await deps.sleep(500); continue; }
        }
        desktopReady(true);
        managed = { pid: pid ?? -1, since: new Date().toISOString() };
        lastFailure = null;
        return { status: "ready", pid: managed.pid, since: managed.since };
      }
      await deps.sleep(500);
    }
    if (pid !== undefined) deps.killGroupSync(pid);
    return fail({ stage: "token-timeout", message: "dsh 运行时启动超时(5 分钟未就绪)", logTail: logTail() });
  }

  async function flow(): Promise<AIRuntimeState> {
    if (await deps.portOpen(proxyPort)) {
      if (deps.env.WORKASIS_DESKTOP_DSH === "1") return fail({ stage: "port-occupied", message: "桌面 DSH 专用端口已被占用，未接管或终止其他进程。请重启软件重试", logTail: logTail() });
      const occupant = await classifyOccupant();
      if (occupant.kind === "blocked") return fail(occupant.error);
      if (occupant.kind === "adopt") {
        managed = { pid: occupant.pid, since: new Date().toISOString() };
        lastFailure = null;
        return { status: "ready", pid: occupant.pid, since: managed.since };
      }
      try {
        await deps.killGroup(occupant.pid);
      } catch (error) {
        return fail({
          stage: "port-occupied",
          message: `旧 dsh 运行时(PID ${occupant.pid})未能停止,放弃拉起`,
          detail: errorMessage(error),
          logTail: logTail(),
        });
      }
      managed = null;
    }
    return spawnAndWait();
  }

  function gate(): AIRuntimeState | null {
    const env = deps.env;
    if (env.NODE_ENV === "test" || env.VITEST !== undefined) return { status: "off" };
    if ((env.AGENT_BACKEND ?? "mock") !== "dsh") return { status: "off" };
    if (!deps.aiEnabled()) return { status: "off" };
    return null;
  }

  async function ensure(): Promise<AIRuntimeState> {
    if (externalUrl !== null) {
      return { status: "external", healthy: await deps.healthz(`${externalUrl}/healthz`) };
    }
    const gated = gate();
    if (gated !== null) return gated;
    if (inFlight !== null) return inFlight;
    if (managed !== null) {
      if (await deps.healthz(localHealthz)) {
        return { status: "ready", pid: managed.pid, since: managed.since };
      }
      managed = null;
      desktopReady(false);
    }
    if (attemptsInWindow() >= CIRCUIT_LIMIT) return circuitOpen();
    if (lastFailure !== null && deps.now() - lastAttempt < BACKOFF_MS) return lastFailure;
    inFlight = flow().finally(() => {
      inFlight = null;
    });
    return inFlight;
  }

  async function status(): Promise<AIRuntimeState> {
    if (externalUrl !== null) {
      return { status: "external", healthy: await deps.healthz(`${externalUrl}/healthz`) };
    }
    const gated = gate();
    if (gated !== null) return gated;
    if (managed !== null) {
      if (await deps.healthz(localHealthz)) {
        return { status: "ready", pid: managed.pid, since: managed.since };
      }
      return fail({
        stage: "upstream-dead",
        message: "dsh 运行时已失去响应(健康检查未通过)",
        logTail: logTail(),
      });
    }
    if (inFlight !== null) return { status: "starting", stage: "启动 dsh 运行时" };
    if (lastFailure !== null) return lastFailure;
    return { status: "stopped" };
  }

  async function retry(): Promise<AIRuntimeState> {
    attempts = [];
    lastFailure = null;
    lastAttempt = 0;
    return ensure();
  }

  return { ensure, status, retry };
}

const singleton = createAIRuntime({
  env: process.env,
  aiEnabled: () => {
    try {
      return getAiEnabled(appDbPath());
    } catch {
      return false;
    }
  },
  portOpen: (port) =>
    new Promise((resolve) => {
      const sock = net.connect({ host: "127.0.0.1", port });
      sock.setTimeout(1000);
      sock.once("connect", () => {
        sock.end();
        resolve(true);
      });
      sock.once("error", () => resolve(false));
      sock.once("timeout", () => {
        sock.destroy();
        resolve(false);
      });
    }),
  portOwnerPid: (port) => {
    try {
      const out = execFileSync("lsof", ["-nP", `-iTCP:${port}`, "-sTCP:LISTEN", "-t"], {
        stdio: ["ignore", "pipe", "ignore"],
      }).toString().trim();
      const pid = Number(out.split("\n")[0]);
      return Promise.resolve(Number.isSafeInteger(pid) && pid > 0 ? pid : null);
    } catch {
      return Promise.resolve(null);
    }
  },
  cmdlineOf: (pid) => {
    try {
      return execFileSync("ps", ["-p", String(pid), "-o", "command="], {
        stdio: ["ignore", "pipe", "ignore"],
      }).toString().trim();
    } catch {
      return null;
    }
  },
  healthz: async (url) => {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(2000), cache: "no-store" });
      return res.ok;
    } catch {
      return false;
    }
  },
  spawnRuntime: ({ command, args, env, logPath }) => {
    mkdirSync(path.dirname(logPath), { recursive: true });
    const logFd = openSync(logPath, "a");
    try {
      const child = spawn(command, args, {
        cwd: process.cwd(),
        detached: process.platform !== "win32",
        windowsHide: true,
        stdio: env.WORKASIS_DESKTOP_DSH === "1" ? ["ignore", logFd, logFd, "ipc"] : ["ignore", logFd, logFd],
        env,
      });
      child.unref();
      child.channel?.unref();
      return { pid: child.pid, onExit: (cb) => child.once("exit", cb) };
    } finally {
      closeSync(logFd);
    }
  },
  killGroup: (pid) => stopProcessGroup(pid),
  killGroupSync: (pid) => {
    try {
      if (process.platform === "win32") execFileSync("taskkill.exe", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
      else process.kill(-pid, "SIGTERM");
    } catch {
      // ESRCH: 进程组已不在,收尸目标达成
    }
  },
  onParentExit: (reap) => process.once("exit", reap),
  now: () => Date.now(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
});

export function ensureAIRuntime(): Promise<AIRuntimeState> {
  return singleton.ensure();
}

export function aiRuntimeStatus(): Promise<AIRuntimeState> {
  return singleton.status();
}

export function retryAIRuntime(): Promise<AIRuntimeState> {
  return singleton.retry();
}
