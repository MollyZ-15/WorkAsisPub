import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  bumpSessionEpoch,
  getSessionEpoch,
  sessionEpochJwt,
} from "../../lib/auth/session-epoch";

/**
 * 会话失效纪元:登出/改密码时 +1,签发在会话 JWT 里。
 * 纯靠删 cookie 的登出挡不住 proxy.ts 的中间件——NextAuth 会对每个受保护请求
 * 重签并重发会话 cookie(@auth/core/lib/actions/session.js 里 jwt.encode +
 * sessionCookies),后台请求会把刚删掉的会话种回来。纪元对不上就判定会话无效
 * (jwt 回调返回 null),@auth/core 会连带清掉 cookie,复活无从谈起。
 */

let dir: string;
let dbPath: string;

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "session-epoch-"));
  dbPath = path.join(dir, "app.db");
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("会话纪元读写", () => {
  it("未写过时为 0", () => {
    expect(getSessionEpoch(dbPath)).toBe(0);
  });

  it("bump 递增并落盘,后续读取看得到", () => {
    expect(bumpSessionEpoch(dbPath)).toBe(1);
    expect(bumpSessionEpoch(dbPath)).toBe(2);
    expect(getSessionEpoch(dbPath)).toBe(2);
  });
});

describe("会话 JWT 的纪元声明", () => {
  it("登录签发:打上当前纪元", () => {
    bumpSessionEpoch(dbPath);
    expect(sessionEpochJwt(dbPath, { sub: "owner" }, true)).toEqual({
      sub: "owner",
      sessionEpoch: 1,
    });
  });

  it("刷新时纪元一致:原样放行(不重打,免得刷新变成再授权)", () => {
    bumpSessionEpoch(dbPath);
    bumpSessionEpoch(dbPath);
    const token = { sub: "owner", sessionEpoch: 2 };
    expect(sessionEpochJwt(dbPath, token, false)).toEqual(token);
  });

  it("刷新时纪元已变:判定无效(登出后中间件重发的 cookie 不能复活会话)", () => {
    const token = { sub: "owner", sessionEpoch: 0 };
    bumpSessionEpoch(dbPath);
    expect(sessionEpochJwt(dbPath, token, false)).toBeNull();
  });

  it("纪元缺失的旧 token 一律无效(上线即让存量会话全部失效)", () => {
    expect(sessionEpochJwt(dbPath, { sub: "owner" }, false)).toBeNull();
  });

  it("登录路径不因旧纪元误判,且保留已有声明", () => {
    const token = { sub: "owner", aiEpoch: 7, sessionEpoch: 0 };
    bumpSessionEpoch(dbPath);
    expect(sessionEpochJwt(dbPath, token, true)).toEqual({
      sub: "owner",
      aiEpoch: 7,
      sessionEpoch: 1,
    });
  });
});
