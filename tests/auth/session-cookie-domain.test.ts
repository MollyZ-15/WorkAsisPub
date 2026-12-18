import { expect, it } from "vitest";
import {
  sessionCookiesForDomain,
  withSessionCookieDomain,
} from "../../lib/auth/session-cookie-domain";

const SESSION_SET =
  "__Secure-authjs.session-token=abc123; Path=/; HttpOnly; Secure; SameSite=Lax";
const CSRF_SET =
  "__Host-authjs.csrf-token=def456; Path=/; HttpOnly; Secure; SameSite=Lax";
const SIGNOUT_SET =
  "__Secure-authjs.session-token=; Path=/; HttpOnly; Secure; SameSite=Lax; Expires=Thu, 01 Jan 1970 00:00:00 GMT";

it("域名入口登录:会话 cookie 追加父域 Domain,子域应用(dsh)才收得到", () => {
  expect(
    withSessionCookieDomain([SESSION_SET], "work.example.com", ".example.com"),
  ).toEqual([`${SESSION_SET}; Domain=.example.com`]);
});

it("只改会话 cookie:__Host- 前缀的 csrf 按规范禁止 Domain,保持原样", () => {
  expect(
    withSessionCookieDomain([CSRF_SET], "work.example.com", ".example.com"),
  ).toEqual([CSRF_SET]);
});

it("登出清除也要带 Domain,否则清不掉带 Domain 的旧 cookie", () => {
  expect(
    withSessionCookieDomain([SIGNOUT_SET], "work.example.com", ".example.com"),
  ).toEqual([`${SIGNOUT_SET}; Domain=.example.com`]);
});

it("IP/localhost 直连入口不加 Domain(加了浏览器按域不匹配拒收,会登不上)", () => {
  for (const host of ["101.34.55.246", "localhost", "[::1]"]) {
    expect(withSessionCookieDomain([SESSION_SET], host, ".example.com")).toEqual([
      SESSION_SET,
    ]);
  }
});

it("非子域不误加:后缀必须落在域边界上", () => {
  for (const host of ["evil-example.com", "example.com.evil.com"]) {
    expect(
      withSessionCookieDomain([SESSION_SET], host, ".example.com"),
    ).toEqual([SESSION_SET]);
  }
  // 父域本身也算匹配(裸域部署时)
  expect(
    withSessionCookieDomain([SESSION_SET], "example.com", ".example.com"),
  ).toEqual([`${SESSION_SET}; Domain=.example.com`]);
});

it("host 带端口(x-forwarded-host 原样)也按主机名匹配", () => {
  expect(
    withSessionCookieDomain([SESSION_SET], "work.example.com:8443", ".example.com"),
  ).toEqual([`${SESSION_SET}; Domain=.example.com`]);
});

it("未配置 AUTH_COOKIE_DOMAIN 时一律不动(本地开发与纯 IP 部署零影响)", () => {
  expect(withSessionCookieDomain([SESSION_SET], "work.example.com", undefined)).toEqual([
    SESSION_SET,
  ]);
  expect(withSessionCookieDomain([SESSION_SET], "work.example.com", "")).toEqual([
    SESSION_SET,
  ]);
});

it("已有 Domain 属性时替换而不是叠加", () => {
  const withOld = `${SESSION_SET}; Domain=.old.example`;
  expect(
    withSessionCookieDomain([withOld], "work.example.com", ".example.com"),
  ).toEqual([`${SESSION_SET}; Domain=.example.com`]);
});

// --- sessionCookiesForDomain:服务端 signIn(server action)路径的 cookie 重发计划 ---

it("server action 登录:jar 里的会话 cookie 需要在父域重发一份", () => {
  expect(
    sessionCookiesForDomain(
      ["__Secure-authjs.session-token", "__Host-authjs.csrf-token"],
      "work.example.com",
      ".example.com",
    ),
  ).toEqual([{ name: "__Secure-authjs.session-token", domain: ".example.com" }]);
});

it("两种会话 cookie 名都识别(非安全前缀用于 http 开发)", () => {
  expect(
    sessionCookiesForDomain(
      ["authjs.session-token", "__Secure-authjs.session-token"],
      "work.example.com",
      ".example.com",
    ),
  ).toEqual([
    { name: "authjs.session-token", domain: ".example.com" },
    { name: "__Secure-authjs.session-token", domain: ".example.com" },
  ]);
});

it("重发计划同样受 host/配置门控:IP 入口与未配置时为空", () => {
  const jar = ["__Secure-authjs.session-token"];
  expect(sessionCookiesForDomain(jar, "101.34.55.246", ".example.com")).toEqual([]);
  expect(sessionCookiesForDomain(jar, "work.example.com", undefined)).toEqual([]);
  expect(sessionCookiesForDomain(jar, "work.example.com", "")).toEqual([]);
  expect(sessionCookiesForDomain(jar, "evil-example.com", ".example.com")).toEqual([]);
});
