import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "@/app/launch/route";
import { setLastMode } from "@/lib/settings/mode";

vi.mock("server-only", () => ({}));

/**
 * /launch 是 PWA 的 start_url(manifest 见 app/manifest.ts),iOS「添加到主屏幕」
 * 后每次点图标都从这里进入。Next standalone 把 route handler 的 req.url 建成监听
 * 地址(0.0.0.0:3000),不看 Host 头(与 auth 路由 2026-10-08 实测同一行为)——
 * 跳转基址若取自 req.url,主屏幕图标会被 302 到 http://0.0.0.0:3000/...,
 * Safari 报「不允许使用受限制的网络端口」(2026-10-18 生产实测)。
 * 相对 Location 让两个入口(IP:8443 / CF 域名)各自闭环,且不可能漏出内部地址。
 */
const internalUrl = "http://0.0.0.0:3000/launch";

let root: string;
let dbPath: string;
beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "launch-route-"));
  dbPath = path.join(root, "app.db");
  vi.stubEnv("APP_DB_PATH", dbPath);
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

describe("GET /launch", () => {
  it("redirects with a site-relative Location, never the listen address", () => {
    const res = GET(new Request(internalUrl));
    expect(res.status).toBeGreaterThanOrEqual(300);
    expect(res.status).toBeLessThan(400);
    const location = res.headers.get("location") ?? "";
    expect(location.startsWith("/")).toBe(true);
    expect(location).not.toContain("0.0.0.0");
  });

  it("lands on the last-used mode home", () => {
    expect(GET(new Request(internalUrl)).headers.get("location")).toBe("/");
    setLastMode(dbPath, "work");
    expect(GET(new Request(internalUrl)).headers.get("location")).toBe("/work");
  });
});
