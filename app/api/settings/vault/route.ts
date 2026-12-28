import { expandHome } from "@/lib/settings/expand-home";
import { constants } from "node:fs";
import { access, stat } from "node:fs/promises";
import path from "node:path";
import { appDbPath, dbPath, vaultPath } from "@/lib/env";
import { getProfileValue, setProfileValue } from "@/lib/settings/profile";
import { rebuildIndex } from "@/lib/stats/habits";
import { VaultStore } from "@/lib/vault/store";
import { reconcileVaultAi } from "@/lib/vault/ai-setup";
import { beginVaultSwitch, cancelVaultSwitch, finishVaultSwitch, setVaultSwitchPhase, vaultContext } from "@/lib/agent/vault-context";
import { drainVaultExecutions } from "@/lib/agent/vault-switch";

/**
 * GET/PUT /api/settings/vault — markdown 数据位置(vault 根目录)。
 * 只切换指针,不搬移文件;PUT 写入立即生效,传空字符串 = 清除覆盖(回落 env)。
 */

async function dirError(abs: string): Promise<string | null> {
  let st;
  try {
    st = await stat(abs);
  } catch {
    return "目录不存在,请先创建(可把旧 vault 内容拷进去)";
  }
  if (!st.isDirectory()) return "该路径不是目录";
  try {
    await access(abs, constants.R_OK | constants.W_OK | constants.X_OK);
  } catch {
    return "目录不可读写或不可访问";
  }
  return null;
}

export async function GET() {
  const override = getProfileValue(appDbPath(), "vaultPath")?.trim() || null;
  const current = vaultPath();
  const source =
    override !== null ? "db" : process.env.VAULT_PATH?.trim() ? "env" : "default";
  const abs = path.resolve(expandHome(current));
  return Response.json({
    path: current,
    absolutePath: abs,
    source,
    override,
    valid: (await dirError(abs)) === null,
    aiSetup: vaultContext(appDbPath()),
    obsidianLocalPath: getProfileValue(appDbPath(), "obsidianLocalPath")?.trim() || null,
    ...(process.env.WORKASIS_DESKTOP === "1" ? { desktop: true } : {}),
  });
}

/**
 * 本机 Obsidian 仓库路径(供浏览器拼 obsidian:// URI)。
 * 纯客户端便利设置:服务器无法访问该路径,不做存在性校验,空字符串 = 清除。
 * 调用前须已经过 obsidianLocalPath 校验(见 PUT 入口)。
 */
function saveObsidianLocalPath(trimmed: string): Response {
  setProfileValue(appDbPath(), "obsidianLocalPath", trimmed);
  return Response.json({ ok: true, obsidianLocalPath: trimmed === "" ? null : trimmed });
}

export async function PUT(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "请求体须为 JSON" }, { status: 400 });
  }
  const fields = body as Record<string, unknown> | null;
  const raw = fields?.path;
  const rawObsidian = fields?.obsidianLocalPath;
  if (rawObsidian !== undefined) {
    if (typeof rawObsidian !== "string") {
      return Response.json({ error: "字段 obsidianLocalPath 须为字符串" }, { status: 400 });
    }
    if (rawObsidian.trim().length > 500) {
      return Response.json({ error: "路径最长 500 字符" }, { status: 400 });
    }
  }
  if (raw === undefined) {
    if (rawObsidian === undefined) {
      return Response.json({ error: "字段 path 须为字符串" }, { status: 400 });
    }
    // 仅写本机 Obsidian 路径:不进入 vault 切换
    return saveObsidianLocalPath((rawObsidian as string).trim());
  }
  if (typeof raw !== "string") {
    return Response.json({ error: "字段 path 须为字符串" }, { status: 400 });
  }
  const trimmed = raw.trim();
  const db = appDbPath();
  const abs = path.resolve(expandHome(trimmed || process.env.VAULT_PATH?.trim() || "./vault"));
  const err = await dirError(abs);
  if (err !== null) {
    return Response.json({ error: err }, { status: 400 });
  }
  let owner: string;
  try { owner = beginVaultSwitch(db, { drain: true }); } catch (error) {
    return Response.json({ error: String(error instanceof Error ? error.message : error) }, { status: 409 });
  }
  let saved = false;
  let barrier: ReturnType<typeof VaultStore.pauseWrites> | undefined;
  try {
    await drainVaultExecutions(db);
    barrier = VaultStore.pauseWrites(vaultPath());
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([barrier.drained, new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error("Next 写入尚未排空，保留旧目录，请稍后重试")), 15_000);
      })]);
    } finally { if (timer) clearTimeout(timer); }
    setVaultSwitchPhase(db, owner, "switching");
    setProfileValue(db, "vaultPath", trimmed === "" ? "" : abs);
    saved = true;
    barrier.resume();
    setVaultSwitchPhase(db, owner, "initializing");
    const aiSetup = await reconcileVaultAi(abs);
    await rebuildIndex(new VaultStore(abs), dbPath(), owner);
    setVaultSwitchPhase(db, owner, "restoring");
    finishVaultSwitch(db, abs, aiSetup, owner);
    if (rawObsidian !== undefined) {
      setProfileValue(db, "obsidianLocalPath", (rawObsidian as string).trim());
    }
    return Response.json({ ok: true, path: abs, aiSetup });
  } catch (error) {
    if (!saved) {
      setVaultSwitchPhase(db, owner, "error");
      return Response.json({ error: error instanceof Error ? error.message : String(error), retry: true }, { status: 409 });
    }
    finishVaultSwitch(db, abs, { ready: false, error: error instanceof Error ? error.message : String(error) }, owner);
    return Response.json({ error: "目录已保存，但索引更新失败，请重试保存", aiSetup: vaultContext(db) }, { status: 500 });
  } finally { barrier?.resume(); cancelVaultSwitch(db, owner); }
}
