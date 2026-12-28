import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, it, expect, vi, beforeEach } from "vitest";
import ModeCard from "@/components/settings/ModeCard";

const nav = vi.hoisted(() => ({ pathname: "/" }));
vi.mock("next/navigation", () => ({
  usePathname: () => nav.pathname,
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));

// 集成清单永远不返回 —— 用来验证模式卡不跟它一起等。
vi.mock("@/lib/hooks/useIntegrations", () => ({
  useIntegrations: () => ({ cards: undefined, isLoading: true, mutate: vi.fn() }),
}));

import SettingsCenter from "@/components/settings/SettingsCenter";

/** 选中态按钮上的 aria-current。 */
function currentMode(html: string): string | null {
  const active = html.match(/<button[^>]*aria-current="true"[^>]*>([^<]*)<\/button>/);
  return active?.[1] ?? null;
}

beforeEach(() => {
  nav.pathname = "/";
});

describe("ModeCard", () => {
  it("呈现两个模式,选中当前那个", () => {
    const life = renderToStaticMarkup(React.createElement(ModeCard));
    expect(life).toContain(">Life<");
    expect(life).toContain(">Work<");
    expect(currentMode(life)).toBe("Life");
  });

  it("在工作模式下把 Work 标为选中", () => {
    nav.pathname = "/work";
    expect(currentMode(renderToStaticMarkup(React.createElement(ModeCard)))).toBe("Work");
  });

  it("只在移动端显示 —— 桌面侧栏底部已经有一个切换控件", () => {
    expect(renderToStaticMarkup(React.createElement(ModeCard))).toContain("md:hidden");
  });
});

describe("设置页", () => {
  it("集成清单还没回来时:自给自足的卡照样渲染,依赖清单的卡才等", () => {
    nav.pathname = "/work";
    const html = renderToStaticMarkup(
      React.createElement(SettingsCenter, { authEnabled: true }),
    );
    expect(currentMode(html)).toBe("Work");
    // 慢网络下集成请求超时不应带走关键入口(退出登录等)
    expect(html).toContain("个人资料");
    expect(html).toContain("退出登录");
    expect(html).toContain("本地数据");
    expect(html).toContain("功能扩展");
    // 依赖集成清单的卡片仍在等
    expect(html).not.toContain("微信读书");
    expect(html).not.toContain("Fire 理财");
  });
});
