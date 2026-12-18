import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { SWRConfig } from "swr";
import { describe, it, expect, vi, beforeEach } from "vitest";

const nav = vi.hoisted(() => ({ pathname: "/settings" }));
vi.mock("next/navigation", () => ({
  usePathname: () => nav.pathname,
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));
vi.mock("@/lib/hooks/useIntegrations", () => ({
  useIntegrations: () => ({
    isLoading: false,
    mutate: async () => {},
    cards: ["weread", "xunji", "fire", "bbdc", "calendar"].map(source => ({
      source, name: source, configured: false, state: "unconfigured",
      message: "", lastSyncAt: null, hints: {},
    })),
  }),
}));

import LifeSettingsPage from "@/app/(main)/settings/page";
import WorkSettingsPage from "@/app/(main)/work/settings/page";

const fallback = {
  "/api/library/progress": {
    state: { version: 1, binding: null, records: [], skipped: [], pending: 0 },
    goals: [],
  },
};

function render(page: React.ComponentType): string {
  return renderToStaticMarkup(
    React.createElement(
      SWRConfig,
      { value: { provider: () => new Map(), fallback } },
      React.createElement(page),
    ),
  );
}

beforeEach(() => {
  nav.pathname = "/settings";
});

describe("设置的两个地址", () => {
  it("生活 /settings 与工作 /work/settings 渲染同一份内容", () => {
    const life = render(LifeSettingsPage);
    const work = render(WorkSettingsPage);
    expect(work).toBe(life);
    // 空页面也能「相等」,所以钉住确实渲染了正文。
    expect(life).toContain("设置");
    expect(life).toContain("个人资料");
  });

  it("工作侧的设置地址把模式留在 Work", () => {
    nav.pathname = "/work/settings";
    const html = render(WorkSettingsPage);
    const active = html.match(/<button[^>]*aria-current="true"[^>]*>([^<]*)<\/button>/);
    expect(active?.[1]).toBe("Work");
  });
});
