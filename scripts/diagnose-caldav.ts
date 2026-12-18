/** 只读 Apple Calendar 诊断:只发现 VEVENT 日历,不读取或同步提醒,不写远端。凭据不输出。 */
import { appDbPath } from "../lib/env";
import { resolveString } from "../lib/settings/credentials";
import { createCaldavClient } from "../lib/caldav/client";

function chain(err: unknown, depth = 0): void {
  if (!(err instanceof Error) || depth > 6) return;
  const code = (err as { code?: unknown }).code;
  console.error(`${"  ".repeat(depth)}- ${err.name}: ${err.message}${code ? ` [code=${String(code)}]` : ""}`);
  chain((err as { cause?: unknown }).cause, depth + 1);
}

async function main() {
  const db = appDbPath();
  console.log("app.db:", db);
  const username = resolveString(db, "calendar", "username", "CALDAV_USERNAME");
  const appPassword = resolveString(db, "calendar", "appPassword", "CALDAV_APP_PASSWORD");
  console.log("username 已配置:", !!username, "| appPassword 已配置:", !!appPassword, "| appPassword 长度:", appPassword?.length ?? 0);
  if (!username || !appPassword) process.exit(1);

  const tracingFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    console.log(`→ ${init?.method ?? "GET"} ${url}`);
    try {
      const res = await fetch(input, init);
      console.log(`← ${res.status} ${url}`);
      return res;
    } catch (err) {
      console.error(`✗ 传输失败 ${url}`);
      chain(err);
      throw err;
    }
  }) as typeof fetch;

  try {
    const client = await createCaldavClient({ username, appPassword, fetchImpl: tracingFetch });
    const cols = await client.listCollections();
    console.log(`发现 ${cols.length} 个 Apple Calendar 日历 (不含提醒事项):`);
    for (const c of cols) console.log(`  [${c.kind}] ${c.displayName} — ${c.url}`);
  } catch (err) {
    console.error("最终错误链:");
    chain(err);
    process.exit(1);
  }
}

void main();
