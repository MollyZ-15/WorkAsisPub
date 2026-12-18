/**
 * 诊断用:铸一个与登录态等价的本机会话 cookie(不走密码)。
 * 仅用于本机 E2E(Playwright),不触碰 AUTH_PASSWORD_HASH。
 *   npx tsx scripts/dbg-mint-session.ts
 */
import { loadEnvConfig } from "@next/env";
loadEnvConfig(process.cwd(), process.env.NODE_ENV !== "production");

import { encode } from "next-auth/jwt";
import { appDbPath } from "../lib/env";
import { getSessionEpoch } from "../lib/auth/session-epoch";
import { getAiEpoch } from "../lib/settings/ai";

async function main() {
  const db = appDbPath();
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error("AUTH_SECRET 未配置");
  const token = await encode({
    token: {
      sub: "owner",
      name: "Owner",
      sessionEpoch: getSessionEpoch(db),
      aiEpoch: getAiEpoch(db),
    },
    secret,
    salt: "authjs.session-token",
    maxAge: 30 * 24 * 3600,
  });
  console.log(token);
}

void main();
