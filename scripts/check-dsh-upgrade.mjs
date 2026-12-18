import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { once } from "node:events";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Pass the directory of a separately installed candidate npm dependency tree.
const candidate = process.argv[2];
if (!candidate) throw new Error("Usage: node scripts/check-dsh-upgrade.mjs <candidate npm project> [--memory] [--boot]");
const modules = resolve(candidate, "node_modules");
const cli = join(modules, "@deepseek-ai/dsh/lib/bin.js");
const stage = mkdtempSync(join(tmpdir(), "workasis-dsh-check-"));
try {
  symlinkSync(modules, join(stage, "node_modules"), "dir");
  for (const file of ["dsh-compat.mjs", "dsh-plugin-install.mjs"]) {
    copyFileSync(fileURLToPath(new URL(`../server/${file}`, import.meta.url)), join(stage, file));
  }
  const { ensureWorkasisPlugin } = await import(pathToFileURL(join(stage, "dsh-plugin-install.mjs")));
  const { dshWebArgs, memoryPython } = await import(pathToFileURL(join(stage, "dsh-compat.mjs")));
  const home = join(stage, "home");
  const profile = join(home, "profiles", "web");
  const pluginDir = fileURLToPath(new URL("../server/dsh-plugin", import.meta.url));
  const env = { PATH: process.env.PATH, HOME: stage, TMPDIR: stage, DSH_HOME: home, DSH_WORKSPACE: stage };
  if (process.argv.includes("--memory")) {
    const install = spawnSync(process.execPath, [cli, "plugin", "--profile", "web", "add", "@furongjun1999/dsh-memory@0.10.4"], {
      cwd: stage, env, encoding: "utf8", timeout: 120_000,
    });
    if (install.error) throw install.error;
    assert.equal(install.status, 0, install.stderr || install.stdout);
  }
  ensureWorkasisPlugin({ profileDir: profile, pluginDir, runPnpm() {} });
  const result = spawnSync(process.execPath, [cli, ...dshWebArgs(0, { dumpConfig: true })], {
    cwd: stage,
    env,
    encoding: "utf8",
    timeout: 60_000,
  });
  if (result.error) throw result.error;
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.match(result.stdout, /workasis-tools/);
  const version = JSON.parse(readFileSync(join(modules, "@deepseek-ai/dsh/package.json"), "utf8")).version;
  if (/^0\.2\./.test(version)) assert.match(result.stdout, /ui-plugin-market/);
  if (process.argv.includes("--memory")) assert.match(result.stdout, /id: furongjun1999-dsh-memory/);
  console.log(`DSH ${version}: WorkAsis profile composes successfully`);
  if (process.argv.includes("--boot")) {
    const python = memoryPython(profile, env);
    await checkBoot(dshWebArgs(0), { ...env, ...(python && { MDCG_PYTHON: python }) });
    console.log(`DSH ${version}: Web host and WorkAsis tool registered successfully`);
  }
} finally {
  rmSync(stage, { recursive: true, force: true });
}


async function checkBoot(args, env) {
  const api = createServer((_req, res) => {
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ tools: [{ name: "upgrade_check", description: "Upgrade check", parameters: { type: "object", properties: {} } }] }));
  });
  api.listen(0, "127.0.0.1");
  await once(api, "listening");
  const child = spawn(process.execPath, [cli, ...args], {
    cwd: stage, stdio: ["ignore", "pipe", "pipe"],
    env: {
      ...env,
      AGENT_TOOLS_URL: `http://127.0.0.1:${api.address().port}/api/internal/agent-tools`,
      DSH_INTERNAL_SECRET: "isolated-upgrade-check",
      DSH_DRAIN_PORT: "0",
    },
  });
  const exited = once(child, "exit");
  let log = "";
  const record = (chunk) => { log += chunk; };
  child.stdout.on("data", record);
  child.stderr.on("data", record);
  const withMemory = process.argv.includes("--memory");
  try {
    const deadline = Date.now() + 45_000;
    while (Date.now() < deadline && child.exitCode === null) {
      if (log.includes("dsh web:") && log.includes("已注册 1 个领域工具")
          && (!withMemory || log.includes("代校验"))) break;
      await new Promise((done) => setTimeout(done, 200));
    }
    const safe = log.replace(/([?&]token=)[A-Za-z0-9_-]+/g, "$1[redacted]");
    assert.match(safe, /dsh web:/);
    assert.match(safe, /已注册 1 个领域工具/);
    assert.doesNotMatch(safe, /did not activate|握手失败/);
    if (withMemory) assert.match(safe, /代校验/);
  } finally {
    child.kill();
    const force = setTimeout(() => child.kill("SIGKILL"), 5000);
    try { await exited; } finally { clearTimeout(force); api.close(); }
  }
}
