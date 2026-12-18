import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import WereadCard from "@/components/settings/WereadCard";
import type { IntegrationCard } from "@/lib/hooks/useIntegrations";
import { SWRConfig } from "swr";

vi.mock("next/navigation", () => ({ usePathname: () => "/",  useRouter: () => ({ refresh() {} }) }));

const state = vi.hoisted(() => ({ openNext: false }));
vi.mock("react", async importOriginal => {
  const actual = await importOriginal<typeof import("react")>();
  return { ...actual, useState: (initial: unknown) => {
    const value = state.openNext ? true : initial;
    state.openNext = false;
    return actual.useState(value);
  } };
});

it.each([false, true])("omits legacy cookie controls while retaining API Key authorization (configured=%s)", configured => {
  const card: IntegrationCard = {
    source: "weread", name: "微信读书", configured,
    state: configured ? "ok" : "unconfigured", message: "", lastSyncAt: null, hints: {},
  };
  state.openNext = true;
  const props = { card, refresh: vi.fn() };
  const html = renderToStaticMarkup(React.createElement(WereadCard, props));

  expect(html).toContain("微信读书配置");
  expect(html).toContain("官方 API Key · 验证与同步授权");
  expect(html).toContain("https://weread.qq.com/r/weread-skills");
  expect(html).toContain("验证并保存");
  expect(html).toContain("检测连接");
  expect(html).not.toContain("高级设置");
  expect(html).not.toContain("旧版 Cookie");
  expect(html).not.toContain("手动粘贴 cookie");
  expect(html).not.toContain("清除 Cookie");
  expect(html).not.toContain('aria-label="微信读书 Cookie"');
});

it.each([false, true])("offers the existing reading goal inside one dialog without requiring authorization (configured=%s)", configured => {
  state.openNext = true;
  const html = renderToStaticMarkup(React.createElement(SWRConfig, { value: {
    provider: () => new Map(),
    fallback: { "/api/library/progress": {
      state: { version: 1, binding: null, records: [], skipped: [], pending: 0 },
      goals: [{ rel: "Personal/Goals/2026/reading.md", title: "博览群书", eligible: true, migration: "library-ledger", start: "2026-01-01", end: "2026-12-31" }],
    } },
  } }, React.createElement(WereadCard, {
    card: { source: "weread", name: "微信读书", configured, state: configured ? "ok" : "unconfigured", message: "", lastSyncAt: null, hints: {} },
    refresh: vi.fn(),
  })));
  expect(html.match(/<dialog\b/g)).toHaveLength(1);
  expect(html.match(/aria-label="阅读目标绑定"/g)).toHaveLength(1);
  expect(html.match(/aria-label="微信读书连接"/g)).toHaveLength(1);
  expect(html.match(/<select\b/g)).toHaveLength(1);
  expect(html).toContain('<option value="Personal/Goals/2026/reading.md">博览群书</option>');
  expect(html).toContain("预览历史补录");
  expect(html).not.toContain("<fieldset disabled");
  expect(html).not.toContain("确认绑定并补录 / 更正");
});

it("keeps goal editing and authorization out of the closed compact card", () => {
  const html = renderToStaticMarkup(React.createElement(WereadCard, {
    card: { source: "weread", name: "微信读书", configured: false, state: "unconfigured", message: "", lastSyncAt: null, hints: {} },
    refresh: vi.fn(),
  }));
  expect(html).toContain("管理");
  expect(html).toContain("加载中");
  expect(html).not.toContain("<dialog");
  expect(html).not.toContain("<select");
  expect(html).not.toContain("验证并保存");
});
