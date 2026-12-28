import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { vaultPath } from "@/lib/env";
import { expandHome } from "@/lib/settings/expand-home";
import { readDesktopObsidianVault } from "@/lib/settings/desktop-obsidian";

function run(cmd: string, args: string[]): Promise<Error | null> {
  return new Promise((resolve) => {
    execFile(cmd, args, (e) => resolve(e));
  });
}

async function waitForQuit(): Promise<void> {
  for (let i = 0; i < 20; i++) {
    const alive = await new Promise<boolean>((resolve) => {
      execFile("pgrep", ["-x", "Obsidian"], (e) => resolve(e === null));
    });
    if (!alive) return;
    await new Promise((r) => setTimeout(r, 500));
  }
}

/**
 * POST /api/settings/vault/obsidian — 用 Obsidian 打开当前 vault 目录。
 * obsidian:// URI 只认注册表(obsidian.json)里的 vault,且运行中的 Obsidian
 * 不重读注册表;未注册时写入一条记录后先退出 Obsidian 再用 URI 重开,
 * 让它冷启动加载新注册表并直达目标 vault。仅本地(next dev)macOS 场景可用。
 */
export async function POST() {
  if (process.env.WORKASIS_DESKTOP === "1") {
    // Desktop renderer will open the supported Obsidian URI; this worker
    // provides a read-only lookup and never modifies the Obsidian registry.
    const abs = path.resolve(expandHome(vaultPath()));
    return Response.json(await readDesktopObsidianVault(abs), { headers: { "Cache-Control": "no-store" } });
  }
  if (process.platform !== "darwin") {
    return Response.json({ error: "仅支持 macOS 本地运行" }, { status: 501 });
  }
  const abs = path.resolve(expandHome(vaultPath()));
  const registryPath = path.join(
    os.homedir(),
    "Library/Application Support/obsidian/obsidian.json",
  );
  let registry: { vaults?: Record<string, { path?: string; ts?: number }> };
  try {
    registry = JSON.parse(await readFile(registryPath, "utf8")) as typeof registry;
  } catch {
    return Response.json(
      { error: "读取 Obsidian 配置失败,请确认已安装并运行过 Obsidian" },
      { status: 502 },
    );
  }
  const vaults = registry.vaults ?? {};
  let vaultId =
    Object.entries(vaults).find(([, v]) => v.path === abs)?.[0] ?? null;
  const newlyRegistered = vaultId === null;
  if (newlyRegistered) {
    vaultId = randomBytes(8).toString("hex");
    vaults[vaultId!] = { path: abs, ts: Date.now() };
    registry.vaults = vaults;
    try {
      await writeFile(registryPath, JSON.stringify(registry));
    } catch {
      return Response.json(
        { error: "写入 Obsidian 仓库注册表失败" },
        { status: 502 },
      );
    }
    // 运行中的 Obsidian 不认新注册项,先退出再由 URI 冷启动
    await run("osascript", ["-e", 'tell application "Obsidian" to quit']);
    await waitForQuit();
  }
  const err = await run("open", [`obsidian://open?vault=${vaultId}`]);
  if (err !== null) {
    return Response.json(
      { error: "打开失败,请确认已安装 Obsidian" },
      { status: 502 },
    );
  }
  return Response.json({ ok: true });
}
