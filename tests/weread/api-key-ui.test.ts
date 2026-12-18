import { build } from "esbuild";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import WereadApiKey from "@/components/settings/WereadApiKey";
import WereadCard from "@/components/settings/WereadCard";

it.each(["ok", "unconfigured"] as const)("renders only a compact summary when %s", (state) => {
  const html = renderToStaticMarkup(createElement(WereadCard, {
    card: { source: "weread", name: "微信读书", state, message: "连接状态", configured: false, hints: {}, lastSyncAt: null },
    refresh: async () => {},
  }));
  expect(html).not.toMatch(/>[^<]*扫码登录|登录二维码/);
  expect(html).toContain(state === "ok" ? "管理" : "连接");
  expect(html).toContain('aria-haspopup="dialog"');
  expect(html).not.toContain("手动粘贴 cookie");
  expect(html).not.toContain('type="password"');
  expect(html).not.toContain("文档版本");
});

it("collapses help and diagnostic details without nested scroll regions", () => {
  const html = renderToStaticMarkup(createElement(WereadApiKey));
  expect(html).toMatch(/<details[^>]*><summary[^>]*>如何获取 API Key？/);
  expect(html).toMatch(/<details[^>]*><summary[^>]*>查看检测详情/);
  expect(html).not.toMatch(/<details[^>]*\bopen/);
  expect(html).not.toContain("overflow-y-auto");
});

it("renders official authorization instructions, password input and a disabled saved-key retest", () => {
  const html = renderToStaticMarkup(createElement(WereadApiKey));
  expect(html).toContain('href="https://weread.qq.com/r/weread-skills"');
  expect(html).toContain('type="password"');
  expect(html).toContain("验证并保存");
  expect(html).toContain("检测连接");
  expect(html).toContain("不导入书籍");
  expect(html).toContain("一次成功不能证明长期有效");
  expect(html).toMatch(/disabled=""[^>]*>检测连接/);
});

it("bundles the settings UI without credentials, gateway or Node server code", async () => {
  const result = await build({
    entryPoints: ["components/settings/WereadCard.tsx"],
    bundle: true, platform: "browser", format: "esm", write: false,
    metafile: true, logLevel: "silent",
  });
  expect(Object.keys(result.metafile!.inputs).some((input) => /lib\/(weread\/diagnostics|settings\/credentials)|better-sqlite3|server-only/.test(input))).toBe(false);
  expect(result.outputFiles[0].text).not.toContain("https://i.weread.qq.com/api/agent/gateway");
  expect(result.outputFiles[0].text).not.toContain("/api/settings/integrations/weread/login");
});
