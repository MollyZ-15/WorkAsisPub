import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFile } from "node:fs/promises";
import { expect, it, vi } from "vitest";
import XunjiCard, { XunjiDialog } from "@/components/settings/XunjiCard";
vi.mock("next/navigation", () => ({ usePathname: () => "/",  useRouter: () => ({ refresh() {} }) }));

const card = {
  source: "xunji" as const, name: "训记", configured: true, state: "ok" as const,
  message: "定时拉取训记训练记录,有训练即自动打卡", lastSyncAt: null,
  hints: { apiKey: "xjl…ey", habitId: "h_1", intervalMinutes: "30" },
};

it("卡面只留状态摘要,配置收进管理弹窗", () => {
  const html = renderToStaticMarkup(React.createElement(XunjiCard, { card, refresh: async () => {} }));
  expect(html).toContain("管理");
  expect(html).toContain("每 30 分钟同步");
  expect(html).not.toContain(card.hints.apiKey);
});

// 手动填 API Key 的入口已撤(改为拖入/点选 Skill md 导入,见下一例),这里只锁其余配置项
it("弹窗包含关联习惯、同步间隔与立即同步", () => {
  const html = renderToStaticMarkup(React.createElement(XunjiDialog, { card, refresh: async () => {}, close() {} }));
  for (const text of ["关联习惯", "同步间隔", "保存", "立即同步", "已配置"]) {
    expect(html).toContain(text);
  }
});

it("弹窗支持导入训记 Skill md 文件", () => {
  const html = renderToStaticMarkup(React.createElement(XunjiDialog, { card, refresh: async () => {}, close() {} }));
  expect(html).toContain("导入 Skill 文件");
  expect(html).toMatch(/<input[^>]*type="file"[^>]*accept="[^"]*\.md/);
});

it("弹窗为原生 dialog(showModal)", async () => {
  const code = await readFile("components/settings/XunjiCard.tsx", "utf8");
  expect(code).toContain("<dialog");
  expect(code).toContain("showModal()");
});
