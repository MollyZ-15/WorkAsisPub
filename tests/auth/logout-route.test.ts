import { afterEach, describe, expect, it, vi } from "vitest";

// POST /api/auth/logout 必须把两类会话 cookie(authjs / __Secure-authjs)
// 各自的两份都清掉:host-only 那份(next-auth 登录时写的)与 Domain 那份
// (域名入口补发的)。2026-10-09 生产实测:只清了 Domain 那份,host-only
// 存活 → /login 直接把已登录的用户弹回首页,「退出登录」形同虚设。

const authFn = vi.hoisted(() => vi.fn());
const bumpAiEpoch = vi.hoisted(() => vi.fn());
const bumpSessionEpoch = vi.hoisted(() => vi.fn());
const headerGet = vi.hoisted(() => vi.fn());

vi.mock("@/auth", () => ({ auth: authFn }));
vi.mock("@/lib/env", () => ({ appDbPath: () => "/tmp/logout-route-test.db" }));
vi.mock("@/lib/settings/ai", () => ({ bumpAiEpoch }));
vi.mock("@/lib/auth/session-epoch", () => ({ bumpSessionEpoch }));
vi.mock("next/headers", () => ({ headers: async () => ({ get: headerGet }) }));

async function callPost(): Promise<Response> {
  const { POST } = await import("@/app/api/auth/logout/route");
  return POST();
}

function hostHeader(host: string) {
  headerGet.mockImplementation((name: string) =>
    name === "x-forwarded-host" ? host : null,
  );
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
  authFn.mockReset();
  bumpAiEpoch.mockReset();
  bumpSessionEpoch.mockReset();
  headerGet.mockReset();
});

describe("POST /api/auth/logout", () => {
  it("域名入口:四个变体全清(两个名字 × host-only/Domain)", async () => {
    vi.stubEnv("AUTH_COOKIE_DOMAIN", ".example.com");
    hostHeader("work.example.com");
    authFn.mockResolvedValue({ user: { id: "owner" } });

    const res = await callPost();
    const cookies = res.headers.getSetCookie();

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    for (const name of ["authjs.session-token", "__Secure-authjs.session-token"]) {
      const forName = cookies.filter((c) => c.startsWith(`${name}=`));
      // 一份不带 Domain(清 host-only),一份带父域(清 Domain 变体)
      expect(forName.some((c) => !/;\s*Domain=/i.test(c))).toBe(true);
      expect(forName.some((c) => /;\s*Domain=\.example\.com/i.test(c))).toBe(true);
      expect(forName.every((c) => /Max-Age=0/i.test(c))).toBe(true);
    }
    expect(cookies).toHaveLength(4);
    // 退出登录同时撤销 AI 助手的全部连接
    expect(bumpAiEpoch).toHaveBeenCalledOnce();
    // 并把会话纪元 +1:服务端失效,中间件的滑动续期无法复活会话
    expect(bumpSessionEpoch).toHaveBeenCalledOnce();
  });

  it("IP 直连:只清 host-only,不带 Domain(域不匹配会被浏览器拒收)", async () => {
    vi.stubEnv("AUTH_COOKIE_DOMAIN", ".example.com");
    headerGet.mockImplementation((name: string) =>
      name === "host" ? "101.34.55.246:8443" : null,
    );
    authFn.mockResolvedValue({ user: { id: "owner" } });

    const cookies = (await callPost()).headers.getSetCookie();

    expect(cookies).toHaveLength(2);
    expect(cookies.every((c) => !/;\s*Domain=/i.test(c))).toBe(true);
  });

  it("未配置 AUTH_COOKIE_DOMAIN:不补发 Domain 变体", async () => {
    vi.stubEnv("AUTH_COOKIE_DOMAIN", "");
    hostHeader("work.example.com");
    authFn.mockResolvedValue({ user: { id: "owner" } });

    const cookies = (await callPost()).headers.getSetCookie();

    expect(cookies).toHaveLength(2);
    expect(cookies.every((c) => !/;\s*Domain=/i.test(c))).toBe(true);
  });

  it("未登录调用:不掐断 AI 连接、也不动会话纪元,但照样清 cookie(幂等)", async () => {
    vi.stubEnv("AUTH_COOKIE_DOMAIN", ".example.com");
    hostHeader("work.example.com");
    authFn.mockResolvedValue(null);

    const res = await callPost();

    expect(res.status).toBe(200);
    expect(bumpAiEpoch).not.toHaveBeenCalled();
    // 关键:匿名请求不能把所有人踢下线(否则谁都能 POST 一下就登出全站)
    expect(bumpSessionEpoch).not.toHaveBeenCalled();
    expect(res.headers.getSetCookie()).toHaveLength(4);
  });

  it("AI 纪元撤销失败不阻断退出", async () => {
    vi.stubEnv("AUTH_COOKIE_DOMAIN", ".example.com");
    hostHeader("work.example.com");
    authFn.mockResolvedValue({ user: { id: "owner" } });
    bumpAiEpoch.mockImplementation(() => {
      throw new Error("db locked");
    });

    const res = await callPost();

    expect(res.status).toBe(200);
    expect(res.headers.getSetCookie()).toHaveLength(4);
  });
});
