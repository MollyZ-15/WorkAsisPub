import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import BbdcCard, { BbdcDialog } from "@/components/settings/BbdcCard";
import { build } from "esbuild";
import type { IntegrationCardState } from "@/lib/settings/integrations";
vi.mock("next/navigation", () => ({ usePathname: () => "/",  useRouter: () => ({ refresh() {} }) }));
it.each([
  ["pending", "待确认"], ["paused", "已暂停"], ["idle", "待同步"], ["error", "出错"],
])("renders %s without conflating workflow status and errors", (state, label) => {
  const html = renderToStaticMarkup(React.createElement(BbdcCard, {
    card: { source: "bbdc", name: "不背单词", state: state as IntegrationCardState, message: "fixture", hints: {}, configured: true, lastSyncAt: null },
    refresh: async () => {},
  }));
  expect(html).toContain(label);
  if (state !== "error") expect(html).not.toContain("出错");
});
it("offers binding before diagnosis and does not claim real upstream validation", () => {
  const html = renderToStaticMarkup(React.createElement(BbdcDialog, { close() {}, refresh: async () => {} }));
  expect(html).toContain("保存绑定");
  expect(html).toContain("写入数量（明确选择）");
  expect(html).not.toContain('value="单词"');
  expect(html).toContain("不联网、不导入");
  expect(html).toContain("用户 ID");
  expect(html).toContain("不证明账号所有权");
  expect(html).not.toContain("确认归属并导入");
});
it("keeps binding state types out of the browser server dependency graph", async () => {
  const result = await build({ entryPoints: ["components/settings/BbdcCard.tsx"], bundle: true, platform: "browser", format: "esm", write: false, metafile: true, logLevel: "silent" });
  expect(Object.keys(result.metafile!.inputs).some(name => /better-sqlite3|lib\/bbdc\/service/.test(name))).toBe(false);
});
it("offers a dedicated dialog instead of inline credential echoes", () => {
  const html = renderToStaticMarkup(React.createElement(BbdcCard, {
    card: { source: "bbdc", name: "不背单词", state: "unconfigured", message: "请连接", hints: {}, configured: false, lastSyncAt: null },
    refresh: async () => {},
  }));
  expect(html).toContain('aria-haspopup="dialog"');
  expect(html).toContain("连接");
  expect(html).not.toContain("<input");
});
