import { describe, it, expect } from "vitest";
import { startLogin, pollLogin } from "@/lib/weread/login";

/** 假服务端:按 URL 路由 getLoginUid / getLoginInfo。 */
function fakeWeread(opts: {
  uid?: string;
  pollScript: Array<Record<string, unknown>>;
  uidFail?: boolean;
}) {
  const uid = opts.uid ?? "uid-1";
  let pollIdx = 0;
  return async (input: RequestInfo | URL): Promise<Response> => {
    const url = String(input);
    if (url.startsWith("https://weread.qq.com/api/auth/getLoginUid")) {
      if (opts.uidFail) return new Response(JSON.stringify({}), { status: 200 });
      return new Response(JSON.stringify({ uid }), { status: 200 });
    }
    if (url.startsWith("https://weread.qq.com/api/auth/getLoginInfo")) {
      const step = opts.pollScript[Math.min(pollIdx++, opts.pollScript.length - 1)];
      return new Response(JSON.stringify(step), { status: 200 });
    }
    throw new Error(`意外请求: ${url}`);
  };
}

describe("startLogin", () => {
  it("拿到 uid 并组装确认页地址", async () => {
    const s = await startLogin(fakeWeread({ pollScript: [] }));
    expect(s.uid).toBe("uid-1");
    expect(s.confirmUrl).toBe("https://weread.qq.com/web/confirm?uid=uid-1");
  });

  it("未返回 uid 时抛错", async () => {
    await expect(
      startLogin(fakeWeread({ pollScript: [], uidFail: true }))
    ).rejects.toThrow("uid");
  });
});

describe("pollLogin 状态机", () => {
  it("succeed → confirmed,cookie 为 wr_skey/wr_vid", async () => {
    const f = fakeWeread({
      pollScript: [{ succeed: true, accessToken: "SKEY_X", webLoginVid: 12345 }],
    });
    const r = await pollLogin("u", f);
    expect(r.status).toBe("confirmed");
    expect(r.cookie).toBe("wr_skey=SKEY_X; wr_vid=12345");
  });

  it("succeed 但缺凭据 → failed", async () => {
    const f = fakeWeread({ pollScript: [{ succeed: true }] });
    expect((await pollLogin("u", f)).status).toBe("failed");
  });

  it("LOGIN_TIMEOUT → expired", async () => {
    const f = fakeWeread({ pollScript: [{ succeed: false, logicCode: "LOGIN_TIMEOUT" }] });
    const r = await pollLogin("u", f);
    expect(r.status).toBe("expired");
  });

  it("NEED_OTP 等双重认证 → failed 并引导手动粘贴", async () => {
    for (const logicCode of ["NEED_OTP", "OTP_EXPIRED", "OTP_NOT_MATCH"]) {
      const f = fakeWeread({ pollScript: [{ succeed: false, logicCode }] });
      const r = await pollLogin("u", f);
      expect(r.status).toBe("failed");
      expect(r.message).toContain("双重认证");
    }
  });

  it("未知 logicCode → failed", async () => {
    const f = fakeWeread({ pollScript: [{ succeed: false, logicCode: "SOMETHING_NEW" }] });
    expect((await pollLogin("u", f)).status).toBe("failed");
  });

  it("轮询网络超时 → waiting(前端间隔后继续)", async () => {
    const fetchImpl = async () => {
      throw new Error("timeout");
    };
    expect((await pollLogin("u", fetchImpl)).status).toBe("waiting");
  });
});
