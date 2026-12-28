/**
 * dsh 容器入口:拉起 dsh web(loopback)+ 认证代理(对外)+ 内部控制服务。
 *
 * 环境变量:
 *   DSH_HOME           dsh 数据目录(默认 /data/dsh)
 *   Runtime cwd is always DSH_HOME/runtime; local sessions can use the leased vault.
 *   DSH_INTERNAL_PORT  dsh web 的 loopback 端口(默认 3080)
 *   DSH_PROXY_PORT     认证代理对外端口(默认 3082)
 *   DSH_CONTROL_PORT   内部控制服务端口(默认 3083;不发布到宿主机,仅 compose 网络)
 *   AUTH_SECRET        NextAuth 密钥;缺失时代理拒绝一切请求(fail-closed)
 */
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline";
import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import { createAuthProxy, createSessionVerifier } from "./dsh-auth-proxy.mjs";
import { createPolicyWatcher } from "./dsh-policy.mjs";
import { createControlServer } from "./dsh-control.mjs";
import { dshWebArgs, memoryPython } from "./dsh-compat.mjs";
import { ensureWorkasisPlugin } from "./dsh-plugin-install.mjs";
import { createVaultAdmission } from "./dsh-vault-context.mjs";
import { stopProcessGroup } from "./dsh-process-group.mjs";

const runtimeInstance = randomUUID();
process.env.WORKASIS_RUNTIME_INSTANCE = runtimeInstance;

const DSH_HOME = path.resolve(process.env.DSH_HOME ?? "/data/dsh");
const WORKSPACE = path.join(DSH_HOME, "runtime");
process.env.WORKASIS_DEFAULT_WORKSPACE = WORKSPACE;
const INTERNAL_PORT = Number(process.env.DSH_INTERNAL_PORT ?? 3080);
const PROXY_PORT = Number(process.env.DSH_PROXY_PORT ?? 3082);
const CONTROL_PORT = Number(process.env.DSH_CONTROL_PORT ?? 3083);
const AUTH_SECRET = process.env.AUTH_SECRET ?? "";
// dsh CLI 路径:容器里在 PATH 上;本机开发可给绝对路径(后台启动器会净化 PATH)
const DSH_BIN = process.env.DSH_BIN ?? "dsh";
const desktop = process.env.WORKASIS_DESKTOP_DSH === "1";
const bindHost = desktop ? "127.0.0.1" : "0.0.0.0";

// 领域工具插件:声明依赖 + 写 cordis.patch.yml(patchReload=live,热加载)。
// Rules are mandatory: installation failure must not start an unprotected runtime.
try {
  const { actions } = ensureWorkasisPlugin({
    profileDir: `${DSH_HOME}/profiles/web`,
    pluginDir: process.env.WORKASIS_PLUGIN_DIR ?? "/dsh-plugin/workasis-tools",
    ...(desktop ? { runPnpm: () => {
      // Installation-anchored bundle is shipped in the ZIP with its locked dependencies.
      // No package manager or registry call is required on first use.
      const bundled = path.join(path.dirname(DSH_BIN), "../../../@workasis/dsh-tools/index.js");
      readFileSync(bundled);
    } } : {}),
  });
  if (actions.length > 0) console.log(`[dsh-runtime] workasis 插件安装: ${actions.join(", ")}`);
} catch (error) {
  console.error(`[dsh-runtime] workasis 插件安装失败，AI 暂停: ${error.message}`);
  process.exit(1);
}

let python;
try {
  python = memoryPython(path.join(DSH_HOME, "profiles", "web"));
} catch (error) {
  console.error(`[dsh-runtime] ${error.message}`);
  process.exit(1);
}

const children = [];
function spawnChild(name, command, args, options = {}) {
  const child = spawn(command, args, { stdio: ["ignore", "pipe", "inherit"], detached: process.platform !== "win32", ...options });
  children.push(child);
  child.on("exit", (code, signal) => {
    console.error(`[dsh-runtime] ${name} 退出 code=${code} signal=${signal}`);
    if (!shuttingDown) shutdown(1);
  });
  return child;
}

// 运行时指纹:供拉起方(ai-runtime)识别 3082 占用者是不是自己人、
// env/版本是否漂移;代理监听成功后写入,干净退出前删除。
const RUNTIME_JSON = path.join(DSH_HOME, "runtime.json");
function resolveDshVersion() {
  if (process.env.WORKASIS_DSH_VERSION) return process.env.WORKASIS_DSH_VERSION;
  try {
    if (DSH_BIN.endsWith(".js")) {
      const pkg = JSON.parse(readFileSync(path.join(path.dirname(DSH_BIN), "..", "package.json"), "utf8"));
      return pkg.version ?? "unknown";
    }
  } catch { /* fall through */ }
  return "unknown";
}
function writeRuntimeFingerprint() {
  const secretFingerprint = createHash("sha256")
    .update(`${process.env.DSH_INTERNAL_SECRET ?? ""}|${AUTH_SECRET}`)
    .digest("hex");
  writeFileSync(RUNTIME_JSON, JSON.stringify({
    pid: process.pid,
    startedAt: new Date().toISOString(),
    owner: process.env.WORKASIS_RUNTIME_OWNER ?? "unknown",
    secretFingerprint,
    dshVersion: resolveDshVersion(),
  }));
}

let shuttingDown = false;
async function shutdown(code) {
  if (shuttingDown) return;
  shuttingDown = true;
  try {
    await Promise.all(children.map(child => stopProcessGroup(child.pid)));
    rmSync(RUNTIME_JSON, { force: true });
    process.exit(code);
  } catch (error) {
    // Stay alive and retain admissions; leader exit is not a tree-death certificate.
    console.error(`[dsh-runtime] 停止未确认，保留 lease: ${error.message}`);
    shuttingDown = false;
  }
}
process.on("SIGINT", () => shutdown(0));
process.on("SIGTERM", () => shutdown(0));
if (desktop && process.connected) process.on("disconnect", () => shutdown(0));

// 1. dsh web(loopback only;CLI 拒绝 0.0.0.0,对外由代理出面)
// DSH_BIN 指向 .js 时经 node 拉起(沙箱或无 exec 位环境不允许直接执行 shim)
// 工作区目录可能不存在(本机直跑;容器里由 volume 保证),缺失时 spawn 会报 ENOENT
mkdirSync(WORKSPACE, { recursive: true });
const dshIsJs = DSH_BIN.endsWith(".js");
const dsh = spawnChild("dsh-web", dshIsJs ? process.execPath : DSH_BIN, [
  ...(dshIsJs ? [DSH_BIN] : []),
  ...dshWebArgs(INTERNAL_PORT),
], {
  env: { ...process.env, DSH_HOME, DSH_WORKSPACE: WORKSPACE, ...(python && { MDCG_PYTHON: python }) },
  cwd: WORKSPACE,
});

// 2. 从 stdout 解析进程启动 token(只存内存)
let launchToken;
const rl = createInterface({ input: dsh.stdout });
rl.on("line", (line) => {
  console.log(`[dsh-web] ${line.replace(/([?&]token=)[A-Za-z0-9_-]+/g, "$1[redacted]")}`);
  const match = line.match(/[?&]token=([A-Za-z0-9_-]+)/);
  if (match !== null) launchToken = match[1];
});

const INTERNAL_SECRET = process.env.DSH_INTERNAL_SECRET ?? "";
const verifySession = createSessionVerifier({
  secret: AUTH_SECRET,
  internalSecret: INTERNAL_SECRET,
  policyUrl: process.env.AI_POLICY_URL ?? "http://workasis:3000/api/internal/ai-policy",
});

function verifyInternal(headerValue) {
  if (INTERNAL_SECRET === "" || typeof headerValue !== "string") return false;
  const a = Buffer.from(headerValue);
  const b = Buffer.from(INTERNAL_SECRET);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** 经自身代理的服务端 RPC(带内部凭据)。 */
async function rpcCall(method, request) {
  const res = await fetch(`http://127.0.0.1:${PROXY_PORT}/api/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-dsh-internal": INTERNAL_SECRET },
    body: JSON.stringify({
      type: "client-request",
      rpcId: crypto.randomUUID(),
      method,
      payload: { args: method === "session/list" ? { _request: request } : { request } },
    }),
  });
  const body = await res.json();
  if (body.result?.ok !== true) throw new Error(`${method}: ${JSON.stringify(body.result?.error ?? body)}`);
  return body.result.value;
}

// 全局开关观察器:轮询 Next 策略端点,注入关闭时判断,处理撤销/关闭过渡
let proxy;
const policy = createPolicyWatcher({
  policyUrl: process.env.AI_POLICY_URL ?? "http://workasis:3000/api/internal/ai-policy",
  internalSecret: INTERNAL_SECRET,
  rpcCall,
  onRevoked: () => {
    console.log("[dsh-runtime] 撤销纪元变化,掐断全部已建立连接");
    proxy?.closeAllSockets();
  },
  onDisabled: () => {
    console.log("[dsh-runtime] 全局开关关闭,掐断全部已建立连接");
    proxy?.closeAllSockets();
  },
});

proxy = createAuthProxy({
  upstreamPort: INTERNAL_PORT,
  verifySession,
  getLaunchToken: () => launchToken,
  allowWhileDisabled: policy.allowWhileDisabled,
  verifyInternal,
  // 免登录部署(主应用未配 AUTH_PASSWORD_HASH)时同步放行
  authDisabled: !desktop && !process.env.AUTH_PASSWORD_HASH,
  requireAuthenticatedHealth: desktop,
  vaultAdmission: createVaultAdmission({
    contextUrl: new URL("ai-context", process.env.AI_POLICY_URL ?? "http://workasis:3000/api/internal/ai-policy").toString(),
    secret: INTERNAL_SECRET,
    rpcCall,
    workspace: `${DSH_HOME}/workasis-workspaces`,
    localVaultWorkspace: process.env.WORKASIS_LOCAL_VAULT_WORKSPACE === "1",
    getInstance: () => runtimeInstance,
  }),
});
policy.start();
proxy.listen(PROXY_PORT, bindHost, () => {
  console.log(`[dsh-runtime] 认证代理 listening on :${PROXY_PORT} → 127.0.0.1:${INTERNAL_PORT}`);
  try {
    writeRuntimeFingerprint();
  } catch (error) {
    console.error(`[dsh-runtime] 运行时指纹写入失败: ${error.message}`);
  }
});

// 内部控制服务(永久删除会话等);仅 compose 网络可达,不发布到宿主机
const control = createControlServer({ rpcCall, verifyInternal, homeDir: DSH_HOME,
  blockSessions: async (sessions, all) => {
    const response = await fetch(new URL("ai-context", process.env.AI_POLICY_URL ?? "http://workasis:3000/api/internal/ai-policy"), {
      method: "POST", headers: { "content-type": "application/json", "x-dsh-internal": INTERNAL_SECRET },
      body: JSON.stringify({ action: "block", sessions }), signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) throw new Error("Session cancellation barrier unavailable");
    const drained = await fetch(`http://127.0.0.1:${process.env.DSH_DRAIN_PORT ?? 3084}`, {
      method: "POST", headers: { "content-type": "application/json", "x-dsh-internal": INTERNAL_SECRET },
      body: JSON.stringify({ sessions, all }), signal: AbortSignal.timeout(10_000),
    });
    if (!drained.ok) throw new Error(`Native job drain failed: ${await drained.text()}`);
  },
});
control.listen(CONTROL_PORT, bindHost, () => {
  console.log(`[dsh-runtime] 内部控制服务 listening on :${CONTROL_PORT}`);
});
