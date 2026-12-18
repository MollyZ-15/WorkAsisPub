import { afterEach, describe, expect, it, vi } from "vitest";

// 免登录模式:未配置 AUTH_PASSWORD_HASH 时,auth() 直接返回 owner 会话,
// 中间件形态注入 req.auth;配置后完全委托 NextAuth。
// authDisabled 在模块加载时按 env 判定,故每个用例重新 import。

const nextAuthInner = vi.hoisted(() => vi.fn());

vi.mock("next-auth", () => ({
  default: () => ({
    handlers: {},
    auth: nextAuthInner,
    signIn: vi.fn(),
    signOut: vi.fn(),
  }),
}));
vi.mock("next-auth/providers/credentials", () => ({ default: (config: unknown) => config }));
vi.mock("@/lib/env", () => ({ appDbPath: () => "/tmp/auth-disabled-test.db" }));
vi.mock("@/lib/settings/ai", () => ({ aiSessionJwt: (_db: string, token: unknown) => token }));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
  nextAuthInner.mockClear();
});

describe("免登录模式(未配置 AUTH_PASSWORD_HASH)", () => {
  it("auth() 返回 owner 会话,不触达 NextAuth", async () => {
    vi.stubEnv("AUTH_PASSWORD_HASH", "");
    const { auth, authDisabled } = await import("@/auth");
    expect(authDisabled).toBe(true);
    const session = await auth();
    expect(session?.user?.id).toBe("owner");
    expect(nextAuthInner).not.toHaveBeenCalled();
  });

  it("中间件形态注入 req.auth,且不破坏原请求对象(nextUrl 等)", async () => {
    vi.stubEnv("AUTH_PASSWORD_HASH", "");
    const { auth } = await import("@/auth");
    const seen: unknown[] = [];
    const middleware = (auth as (fn: (req: { auth: unknown }) => void) => unknown)(
      (req) => { seen.push(req); },
    ) as (req: unknown, ctx: unknown) => unknown;
    // 模拟 NextRequest:nextUrl 为原型 getter(展开会丢),直接赋值才能保住
    class FakeNextRequest {
      get nextUrl() { return new URL("http://localhost:3000/"); }
    }
    const req = new FakeNextRequest();
    await middleware(req, {});
    const passed = seen[0] as { auth: { user: { id: string } }; nextUrl: URL };
    expect(passed).toBe(req);
    expect(passed.auth.user.id).toBe("owner");
    expect(passed.nextUrl.pathname).toBe("/");
  });
});

describe("配置密码后", () => {
  it("authDisabled 为 false 且完全委托 NextAuth", async () => {
    vi.stubEnv("AUTH_PASSWORD_HASH", "$2b$10$whatever");
    nextAuthInner.mockResolvedValueOnce(null);
    const { auth, authDisabled } = await import("@/auth");
    expect(authDisabled).toBe(false);
    await auth();
    expect(nextAuthInner).toHaveBeenCalledTimes(1);
  });
});
