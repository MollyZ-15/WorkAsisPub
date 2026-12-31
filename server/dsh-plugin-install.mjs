/**
 * workasis-tools 插件安装(纯逻辑,可单测):
 * 把插件注册进 dsh profile,两步且幂等——
 * 1. 依赖声明:profile package.json 加 "@workasis/dsh-tools": "file:<绝对路径>",
 *    首次声明后跑 pnpm install(材料链进 profile node_modules);
 * 2. 装载条目:cordis.patch.yml 追加 insert 项,配置经 !!js process.env 注入
 *    (密钥不落盘)。patchReload=live,追加即热加载,无需重启 dsh。
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { initializeDshProfile, supportsDshBundles } from "./dsh-compat.mjs";

export const PLUGIN_ID = "workasis-tools";
export const PLUGIN_PACKAGE = "@workasis/dsh-tools";

const INSERT_ENTRY = `\
- insert:
  - id: ${PLUGIN_ID}
    name: "${PLUGIN_PACKAGE}"
    config:
      callbackUrl: !!js process.env.AGENT_TOOLS_URL
      secret: !!js process.env.DSH_INTERNAL_SECRET
`;

/**
 * 确保插件已声明并装载。返回已执行的动作列表(便于日志与测试断言)。
 * @param {{ profileDir: string, pluginDir: string, profileName?: string,
 *           runPnpm?: (cwd: string) => void, log?: { warn?: (msg: string) => void } }} opts
 */
export function ensureWorkasisPlugin({ profileDir, pluginDir, profileName = "web", runPnpm, log = console }) {
  if (!existsSync(join(pluginDir, "index.js"))) {
    throw new Error(`插件源码缺失: ${pluginDir}`);
  }
  const actions = [];
  initializeDshProfile(profileDir, profileName);
  const pkgPath = join(profileDir, "package.json");

  // 1. 依赖声明;文件来源变化时重写并重装,保证插件代码可更新
  const originalPackage = readFileSync(pkgPath, "utf8");
  const pkg = JSON.parse(originalPackage);
  const declared = pkg.dependencies?.[PLUGIN_PACKAGE];
  const want = `file:${pluginDir}`;
  if (declared !== want) {
    pkg.dependencies = { ...(pkg.dependencies ?? {}), [PLUGIN_PACKAGE]: want };
    writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + "\n");
    actions.push("declare");
    const install = runPnpm ?? ((cwd) => {
      const res = spawnSync("pnpm", ["install", "--prefer-offline"], { cwd, stdio: "inherit" });
      if (res.status !== 0) throw new Error(`pnpm install 失败 (exit ${res.status})`);
    });
    try {
      install(profileDir);
      actions.push("install");
    } catch (error) {
      // Preserve retryability: a declaration is not proof of a successful install.
      writeFileSync(pkgPath, originalPackage);
      throw error;
    }
  }

  // file: dependencies are snapshots, not live links. Refresh the flat plugin
  // package before native startup, including newly introduced modules.
  const installedDir = join(profileDir, "node_modules", PLUGIN_PACKAGE);
  mkdirSync(installedDir, { recursive: true });
  for (const entry of readdirSync(pluginDir, { withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const content = readFileSync(join(pluginDir, entry.name));
    const target = join(installedDir, entry.name);
    if (existsSync(target) && readFileSync(target).equals(content)) continue;
    // Replace the inode rather than mutating pnpm's potentially hardlinked copy.
    const temporary = `${target}.${process.pid}.tmp`;
    writeFileSync(temporary, content);
    renameSync(temporary, target);
  }

  // 2. 装载条目(含标记即跳过;幂等)。初始文件的 `[]` 空数组行必须移除,
  // 否则追加的序列项会与它冲突(dsh 解析报 YAML 错误)。
  const patchPath = join(profileDir, "cordis.patch.yml");
  const patch = existsSync(patchPath) ? readFileSync(patchPath, "utf8") : "";
  if (supportsDshBundles) {
    const manifest = JSON.parse(readFileSync(pkgPath, "utf8"));
    const bundles = manifest.dsh.profile.bundles;
    // Git checkouts and editors can use CRLF. Remove only the exact generated
    // block in either newline form; leave user-customized registrations intact.
    const migrated = patch.replace(INSERT_ENTRY.replace(/\n/g, "\r\n"), "").replace(INSERT_ENTRY, "");
    const hasPatchEntries = migrated.split("\n").some((line) => {
      const text = line.trim();
      return text !== "" && !text.startsWith("#");
    });
    if (migrated !== patch || !hasPatchEntries) {
      writeFileSync(patchPath, hasPatchEntries ? migrated : `${migrated.trimEnd()}\n[]\n`);
    }
    // Preserve a user-customized registration instead of mounting a duplicate.
    if (migrated.includes(PLUGIN_ID)) return { actions, profileName };
    if (!bundles.includes(PLUGIN_PACKAGE)) {
      bundles.push(PLUGIN_PACKAGE);
      writeFileSync(pkgPath, JSON.stringify(manifest, null, 2) + "\n");
      actions.push("bundle");
    }
    return { actions, profileName };
  }
  if (!patch.includes(PLUGIN_ID)) {
    const withoutEmpty = patch
      .split("\n")
      .filter((line) => line.trim() !== "[]")
      .join("\n");
    const base = withoutEmpty.trim() === "" ? "" : withoutEmpty.replace(/\s*$/, "\n");
    writeFileSync(patchPath, base + INSERT_ENTRY);
    actions.push("patch");
  }

  return { actions, profileName };
}
