import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import * as boot from "@deepseek-ai/dsh-app-boot";

const require = createRequire(import.meta.url);
const market = "@deepseek-ai/dsh-experimental-plugin-market-bundle";

export const supportsDshBundles = !boot.PROFILE_TEMPLATES;

const templates = boot.PROFILE_TEMPLATES
  ?? (await import("@deepseek-ai/dsh-official-bundles")).PROFILE_TEMPLATES;

export function initializeDshProfile(dir, name) {
  const template = templates[name];
  if (!template) throw new Error(`Unsupported dsh profile: ${name}`);
  boot.initProfile(dir, template.bundles, template.patchReload);

  // The 0.1 rollback runtime cannot load the official market bundle.
  if (name !== "web" || !supportsDshBundles) return;
  require.resolve(`${market}/package.json`);
  const manifest = join(dir, "package.json");
  if (!existsSync(manifest)) throw new Error(`DSH profile manifest missing: ${manifest}`);
  const pkg = JSON.parse(readFileSync(manifest, "utf8"));
  const profile = pkg.dsh?.profile;
  if (!Array.isArray(profile?.bundles)) throw new Error("DSH profile has no bundle list");
  if (profile.bundles.includes(market)) return;
  profile.bundles.push(market);
  writeFileSync(manifest, JSON.stringify(pkg, null, 2) + "\n");
}

export function dshWebArgs(port, { dumpConfig = false } = {}) {
  if (dumpConfig) return ["--profile", "web", "--dump-config"];
  return ["--profile", "web", "--host", "127.0.0.1", "--port", String(port), "--no-open"];
}

export function memoryPython(profileDir, env = process.env) {
  if (env.MDCG_PYTHON) return env.MDCG_PYTHON;
  const manifest = JSON.parse(readFileSync(join(profileDir, "package.json"), "utf8"));
  if (!manifest.dsh?.profile?.bundles?.includes("@furongjun1999/dsh-memory")) return undefined;
  for (const command of ["python3", "python3.12", "python3.11", "python3.10", "python"]) {
    const check = spawnSync(command, ["-c", "import sys; sys.exit(sys.version_info < (3, 10))"], {
      env, stdio: "ignore", timeout: 3_000,
    });
    if (check.status === 0) return command;
  }
  throw new Error("dsh-memory requires Python 3.10+; set MDCG_PYTHON to its executable");
}
