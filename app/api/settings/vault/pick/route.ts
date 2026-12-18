import { execFile } from "node:child_process";
import path from "node:path";
import { appDbPath, vaultPath } from "@/lib/env";
import { getProfileValue } from "@/lib/settings/profile";
import { expandHome } from "@/lib/settings/expand-home";

/**
 * POST /api/settings/vault/pick — 弹 macOS 原生文件夹选择框,返回所选绝对路径。
 * 用户取消返回 { canceled: true };仅本地(next dev)macOS 场景可用。
 */

const PICK_SCRIPT = (defaultDir: string | null) =>
  defaultDir !== null
    ? `POSIX path of (choose folder with prompt "选择 WorkAsis 数据存放目录" default location (POSIX file "${defaultDir}"))`
    : `POSIX path of (choose folder with prompt "选择 WorkAsis 数据存放目录")`;

export async function POST() {
  if (process.platform !== "darwin") {
    return Response.json(
      { error: "原生文件夹选择仅支持 macOS,请手动填写路径" },
      { status: 501 },
    );
  }
  const override = getProfileValue(appDbPath(), "vaultPath")?.trim();
  const current = path.resolve(expandHome(override || vaultPath()));
  const script = PICK_SCRIPT(current);
  const picked = await new Promise<string | null>((resolve) => {
    execFile("osascript", ["-e", script], (err, stdout) => {
      if (err !== null) {
        // 用户点取消:osascript 退出码 1,stderr 含 "User canceled."
        resolve(null);
        return;
      }
      resolve(stdout.trim());
    });
  });
  if (picked === null) {
    return Response.json({ canceled: true });
  }
  // osascript 返回的路径带末尾 "/"
  const cleaned = picked.replace(/\/+$/, "");
  return Response.json({ canceled: false, path: cleaned });
}
