import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bumpSessionEpoch } from "../../lib/auth/session-epoch";

/**
 * auth.ts 的 jwt 回调接线:登录打纪元,刷新比对纪元,对不上返回 null。
 * 返回 null 是 @auth/core 约定的失效信号——它不但把会话当未登录,
 * 还会连带清掉会话 cookie(@auth/core/lib/actions/session.js),
 * 所以 proxy.ts 的中间件再重发 cookie 也复活不了会话。
 */

const captured = vi.hoisted(() => ({ config: undefined as unknown }));

vi.mock("next-auth", () => ({
  default: (config: unknown) => {
    captured.config = config;
    return { handlers: {}, auth: vi.fn(), signIn: vi.fn(), signOut: vi.fn() };
  },
}));
vi.mock("next-auth/providers/credentials", () => ({ default: (config: unknown) => config }));

let dir: string;
let dbPath: string;

vi.mock("@/lib/env", () => ({
  appDbPath: () => process.env.TEST_APP_DB as string,
}));

type JwtCallback = (args: { token: Record<string, unknown>; user?: unknown }) => unknown;

async function loadJwtCallback(): Promise<JwtCallback> {
  vi.resetModules();
  await import("@/auth");
  const config = captured.config as { callbacks: { jwt: JwtCallback } };
  return config.callbacks.jwt;
}

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "jwt-session-epoch-"));
  dbPath = path.join(dir, "app.db");
  process.env.TEST_APP_DB = dbPath;
});

afterEach(() => {
  delete process.env.TEST_APP_DB;
  rmSync(dir, { recursive: true, force: true });
});

describe("jwt 回调的会话纪元", () => {
  it("登录:token 带上当前纪元(同时保留 AI 纪元声明)", async () => {
    bumpSessionEpoch(dbPath);
    const jwt = await loadJwtCallback();

    const token = (await jwt({ token: { sub: "owner" }, user: { id: "owner" } })) as Record<
      string,
      unknown
    >;

    expect(token.sessionEpoch).toBe(1);
    expect(token.aiEpoch).toBe(0);
  });

  it("刷新且纪元一致:原样放行", async () => {
    const jwt = await loadJwtCallback();

    const token = (await jwt({ token: { sub: "owner", sessionEpoch: 0 } })) as Record<
      string,
      unknown
    >;

    expect(token).toMatchObject({ sub: "owner", sessionEpoch: 0 });
  });

  it("登出后(bump 过)刷新:返回 null,会话被判失效", async () => {
    const jwt = await loadJwtCallback();
    const issued = { sub: "owner", sessionEpoch: 0 };

    bumpSessionEpoch(dbPath);

    expect(await jwt({ token: { ...issued } })).toBeNull();
  });

  it("纪元声明缺失的存量 token:返回 null(上线即清空存量会话)", async () => {
    const jwt = await loadJwtCallback();

    expect(await jwt({ token: { sub: "owner" } })).toBeNull();
  });
});
