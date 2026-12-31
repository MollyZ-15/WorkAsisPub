import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { supportsDshBundles } from "../../server/dsh-compat.mjs";
import { ensureWorkasisPlugin, PLUGIN_PACKAGE } from "../../server/dsh-plugin-install.mjs";

function makeProfile(): { profileDir: string; pluginDir: string; cleanup: () => void } {
  const root = mkdtempSync(join(tmpdir(), "dsh-plugin-install-"));
  const profileDir = join(root, "profiles", "web");
  const pluginDir = join(root, "plugin");
  mkdirSync(profileDir, { recursive: true });
  mkdirSync(pluginDir, { recursive: true });
  writeFileSync(join(pluginDir, "index.js"), "export const name = 'workasis-tools';\n");
  writeFileSync(
    join(profileDir, "package.json"),
    JSON.stringify({ name: "dsh-profile-web", private: true, dependencies: {}, dsh: { profile: { bundles: [] } } }, null, 2) + "\n",
  );
  writeFileSync(join(profileDir, "cordis.patch.yml"), "# comment\n[]\n");
  return { profileDir, pluginDir, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

describe("ensureWorkasisPlugin", () => {
  let env: ReturnType<typeof makeProfile>;
  beforeEach(() => { env = makeProfile(); });
  afterEach(() => env.cleanup());

  it("bootstraps a completely empty home with the official web profile before installing", () => {
    rmSync(join(env.profileDir, ".."), { recursive: true, force: true });
    ensureWorkasisPlugin({ ...env, runPnpm: (cwd) => {
      const manifest = JSON.parse(readFileSync(join(cwd, "package.json"), "utf8"));
      expect(manifest.dsh.profile.bundles).toEqual(supportsDshBundles
        ? ["@deepseek-ai/dsh-base", "@deepseek-ai/dsh-web-app", "@deepseek-ai/dsh-experimental-plugin-market-bundle"]
        : ["@deepseek-ai/dsh-base", "@deepseek-ai/dsh-web-app"]);
      expect(readFileSync(join(cwd, "pnpm-workspace.yaml"), "utf8")).toContain("nodeLinker: hoisted");
    } });
    if (supportsDshBundles) {
      const manifest = JSON.parse(readFileSync(join(env.profileDir, "package.json"), "utf8"));
      expect(manifest.dsh.profile.bundles).toContain(PLUGIN_PACKAGE);
    } else {
      expect(readFileSync(join(env.profileDir, "cordis.patch.yml"), "utf8")).toContain("workasis-tools");
    }
  });

  it("首次:声明依赖 + 跑 pnpm + 追加 patch 条目", () => {
    const installs: string[] = [];
    const { actions } = ensureWorkasisPlugin({
      ...env,
      runPnpm: (cwd) => installs.push(cwd),
      log: { warn: () => {} },
    });
    expect(actions).toEqual(["declare", "install", supportsDshBundles ? "bundle" : "patch"]);
    expect(installs).toEqual([env.profileDir]);

    const pkg = JSON.parse(readFileSync(join(env.profileDir, "package.json"), "utf8"));
    expect(pkg.dependencies[PLUGIN_PACKAGE]).toBe(`file:${env.pluginDir}`);

    const patch = readFileSync(join(env.profileDir, "cordis.patch.yml"), "utf8");
    if (supportsDshBundles) {
      expect(pkg.dsh.profile.bundles).toContain(PLUGIN_PACKAGE);
      expect(patch).toBe("# comment\n[]\n");
      return;
    }
    expect(patch).toContain("workasis-tools");
    expect(patch).toContain("!!js process.env.AGENT_TOOLS_URL");
    expect(patch).toContain("!!js process.env.DSH_INTERNAL_SECRET");
    // 注释保留;空数组 `[]` 行必须移除,否则与追加的序列项冲突(YAML 解析失败)
    expect(patch.startsWith("# comment\n")).toBe(true);
    expect(patch).not.toMatch(/^\[\]$/m);
  });

  it("文件不存在时从零创建", () => {
    rmSync(join(env.profileDir, "cordis.patch.yml"));
    ensureWorkasisPlugin({ ...env, runPnpm: () => {}, log: { warn: () => {} } });
    const patch = readFileSync(join(env.profileDir, "cordis.patch.yml"), "utf8");
    if (!supportsDshBundles) expect(patch).toContain("- insert:");
    else expect(patch).not.toContain("workasis-tools");
  });

  it.skipIf(!supportsDshBundles).each(["\n", "\r\n"])("migrates generated patches regardless of newline %j", (newline) => {
    const patchPath = join(env.profileDir, "cordis.patch.yml");
    const legacyPatch = readFileSync(new URL("../../server/dsh-plugin/cordis.patch.yml", import.meta.url), "utf8");
    writeFileSync(patchPath, `# existing comment\n${legacyPatch.replace(/\r?\n/g, newline)}`);
    ensureWorkasisPlugin({ ...env, runPnpm() {} });
    expect(readFileSync(patchPath, "utf8")).toBe("# existing comment\n[]\n");
    const manifest = JSON.parse(readFileSync(join(env.profileDir, "package.json"), "utf8"));
    expect(manifest.dsh.profile.bundles).toContain(PLUGIN_PACKAGE);
  });

  it("二次运行幂等:无动作", () => {
    const opts = { ...env, runPnpm: () => {}, log: { warn: () => {} } };
    ensureWorkasisPlugin(opts);
    const { actions } = ensureWorkasisPlugin(opts);
    expect(actions).toEqual([]);
  });

  it("refreshes installed code and newly added drain files when the source path is unchanged", () => {
    const opts = { ...env, runPnpm: () => {} };
    ensureWorkasisPlugin(opts);
    const installed = join(env.profileDir, "node_modules", PLUGIN_PACKAGE);
    mkdirSync(installed, { recursive: true });
    writeFileSync(join(installed, "index.js"), "old entry");
    writeFileSync(join(env.pluginDir, "index.js"), "import './drain.mjs';\n");
    writeFileSync(join(env.pluginDir, "drain.mjs"), "export const drain = true;\n");
    ensureWorkasisPlugin(opts);
    expect(readFileSync(join(installed, "index.js"), "utf8")).toBe("import './drain.mjs';\n");
    expect(readFileSync(join(installed, "drain.mjs"), "utf8")).toBe("export const drain = true;\n");
    expect(ensureWorkasisPlugin(opts).actions).toEqual([]);
  });

  it("pnpm failure prevents an unprotected runtime and retries on the next launch", () => {
    expect(() => ensureWorkasisPlugin({
      ...env,
      runPnpm: () => { throw new Error("spawn pnpm ENOENT"); },
    })).toThrow("ENOENT");
    const installs: string[] = [];
    ensureWorkasisPlugin({ ...env, runPnpm: (cwd) => { installs.push(cwd); } });
    expect(installs).toEqual([env.profileDir]);
  });

  it("插件源码缺失:抛错", () => {
    rmSync(join(env.pluginDir, "index.js"));
    expect(() => ensureWorkasisPlugin({ ...env, runPnpm: () => {}, log: { warn: () => {} } })).toThrow(
      /插件源码缺失/,
    );
  });

  it("依赖声明漂移(旧路径):重写并重装", () => {
    const pkgPath = join(env.profileDir, "package.json");
    const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
    pkg.dependencies[PLUGIN_PACKAGE] = "file:/old/path";
    writeFileSync(pkgPath, JSON.stringify(pkg));
    writeFileSync(join(env.profileDir, "cordis.patch.yml"), "- insert:\n  - id: workasis-tools\n");
    const installs: string[] = [];
    const { actions } = ensureWorkasisPlugin({
      ...env,
      runPnpm: (cwd) => installs.push(cwd),
      log: { warn: () => {} },
    });
    expect(actions).toEqual(["declare", "install"]);
    expect(JSON.parse(readFileSync(pkgPath, "utf8")).dependencies[PLUGIN_PACKAGE]).toBe(
      `file:${env.pluginDir}`,
    );
  });
});
