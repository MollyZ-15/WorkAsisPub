import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { isNavActive, navItemsFor } from "@/components/shell/nav-items";
import { modeFromPathname } from "@/lib/mode";

const nav = vi.hoisted(() => ({ pathname: "/" }));
vi.mock("next/navigation", () => ({
  usePathname: () => nav.pathname,
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) =>
    React.createElement("a", { href, ...rest }, children),
}));

import Sidebar from "@/components/shell/Sidebar";
import BottomTabs from "@/components/shell/BottomTabs";

const hrefs = (mode: "life" | "work") => navItemsFor(mode).map((i) => i.href);
const labels = (mode: "life" | "work") => navItemsFor(mode).map((i) => i.label);

describe("按模式取导航项", () => {
  it("生活模式是既有项", () => {
    expect(hrefs("life")).toEqual([
      "/",
      "/taskbook",
      "/timeline",
      "/achievements",
      "/library",
      "/settings",
    ]);
  });

  it("工作模式只有工作侧落点", () => {
    // work 与生活同构(work-life-parity D3):工作台/任务书/成就墙/设置,少图书馆/日记/习惯
    expect(navItemsFor("work")).toEqual([
      expect.objectContaining({ href: "/work", label: "工作台" }),
      expect.objectContaining({ href: "/work/taskbook", label: "任务书" }),
      expect.objectContaining({ href: "/work/knowledge", label: "知识库" }),
      expect.objectContaining({ href: "/work/timeline", label: "时光轴" }),
      expect.objectContaining({ href: "/work/achievements", label: "成就墙" }),
      expect.objectContaining({ href: "/work/settings", label: "设置" }),
    ]);
  });

  it("生活模式不含工作专属入口", () => {
    expect(hrefs("life").filter((href) => href === "/work" || href.startsWith("/work/"))).toEqual([]);
  });

  it("工作模式不含图书馆 / 日记入口(成就墙与时光轴两域都有,各看各域)", () => {
    expect(hrefs("work").filter((href) => ["/library", "/diary"].includes(href))).toEqual([]);
    expect(hrefs("work")).not.toContain("/achievements");
    expect(hrefs("work")).toContain("/work/achievements");
    expect(hrefs("work")).not.toContain("/timeline");
    expect(hrefs("work")).toContain("/work/timeline");
  });

  it("两处导航来自同一份定义", () => {
    expect(navItemsFor("life")).toBe(navItemsFor("life"));
    expect(navItemsFor("work")).toBe(navItemsFor("work"));
  });


  it("「设置」两个模式内容同一份,但地址各在自己域内", () => {
    expect(hrefs("life")).toContain("/settings");
    expect(hrefs("work")).toContain("/work/settings");
    // 工作导航不能指向生活的 /settings —— 那一点就切回 Life 了。
    expect(hrefs("work")).not.toContain("/settings");
  });

  it("每一项都落在本域,点任何一项都不会把模式切走", () => {
    for (const mode of ["life", "work"] as const) {
      for (const href of hrefs(mode)) {
        expect(modeFromPathname(href), `${mode} 的「${href}」`).toBe(mode);
      }
    }
  });

  it("「任务书」两模式同名但不同页", () => {
    expect(labels("life")).toContain("任务书");
    expect(labels("work")).toContain("任务书");
    expect(hrefs("work")).not.toContain("/taskbook");
    expect(hrefs("life")).not.toContain("/work/taskbook");
  });
});

describe("isNavActive", () => {
  it("模式首页只在自身路径上高亮", () => {
    expect(isNavActive("/", "/")).toBe(true);
    expect(isNavActive("/work", "/work")).toBe(true);
    expect(isNavActive("/work/", "/work")).toBe(true);
    // 子页不该把父首页一起点亮
    expect(isNavActive("/work/taskbook", "/work")).toBe(false);
    expect(isNavActive("/work/taskbook", "/")).toBe(false);
  });

  it("前缀相同的其他路径不误判", () => {
    expect(isNavActive("/workshop", "/work")).toBe(false);
  });

  it("工作侧任务书按前缀归属,子路由也算", () => {
    expect(isNavActive("/work/taskbook", "/work/taskbook")).toBe(true);
    expect(isNavActive("/work/taskbook/projects", "/work/taskbook")).toBe(true);
    expect(isNavActive("/taskbook", "/work/taskbook")).toBe(false);
  });

  it("生活侧任务书仍把 goals / habits 归到同一项", () => {
    expect(isNavActive("/taskbook", "/taskbook")).toBe(true);
    expect(isNavActive("/goals", "/taskbook")).toBe(true);
    expect(isNavActive("/habits/gym", "/taskbook")).toBe(true);
  });

  it("设置按各自地址高亮,且不会把所在模式的首页点亮", () => {
    expect(isNavActive("/settings", "/settings")).toBe(true);
    expect(isNavActive("/work/settings", "/work/settings")).toBe(true);
    expect(isNavActive("/work/settings", "/settings")).toBe(false);
    expect(isNavActive("/work/settings", "/work")).toBe(false);
  });
});

/**
 * 只取 <nav> 里的链接 —— 侧栏顶部的品牌标也是个链接，不该算进导航项。
 * 返回顺序即渲染顺序。
 */
function navAnchors(element: React.ReactElement): string[] {
  const html = renderToStaticMarkup(element);
  const nav = html.match(/<nav[^>]*>[\s\S]*?<\/nav>/)?.[0] ?? "";
  return [...nav.matchAll(/<a\s([^>]*)>/g)].map(([, attrs]) => attrs);
}

const hrefOf = (attrs: string) => attrs.match(/href="([^"]+)"/)?.[1] ?? "";

function renderedHrefs(element: React.ReactElement): string[] {
  return navAnchors(element).map(hrefOf);
}

describe("侧栏与底部页签一致", () => {
  beforeEach(() => {
    nav.pathname = "/";
  });

  it.each(["/", "/work"])("%s 下两处项集合一致", (pathname) => {
    nav.pathname = pathname;
    expect(renderedHrefs(React.createElement(BottomTabs))).toEqual(
      renderedHrefs(React.createElement(Sidebar)),
    );
  });

  it("生活模式下两处都不含工作专属入口", () => {
    nav.pathname = "/";
    for (const element of [React.createElement(Sidebar), React.createElement(BottomTabs)]) {
      expect(renderedHrefs(element)).not.toContain("/work");
    }
  });

  it("工作模式下两处一致且不含图书馆入口", () => {
    nav.pathname = "/work";
    for (const element of [React.createElement(Sidebar), React.createElement(BottomTabs)]) {
      const hrefs = renderedHrefs(element);
      // work 与生活同构(work-life-parity D3):成就墙/时光轴两域都有;图书馆仍生活专属
      expect(hrefs).toEqual(["/work", "/work/taskbook", "/work/knowledge", "/work/timeline", "/work/achievements", "/work/settings"]);
    }
  });

  it("工作模式下当前项高亮落在任务书,而不是工作台", () => {
    nav.pathname = "/work/taskbook";
    const active = navAnchors(React.createElement(BottomTabs))
      .filter((attrs) => attrs.includes("font-bold"))
      .map(hrefOf);
    expect(active).toEqual(["/work/taskbook"]);
  });

  it("两个模式下高亮项都判定正确", () => {
    const cases: [string, string][] = [
      ["/", "/"],
      ["/work", "/work"],
      ["/work/taskbook", "/work/taskbook"],
      ["/settings", "/settings"],
      ["/work/settings", "/work/settings"],
      ["/library/shelf", "/library"],
    ];
    for (const [pathname, expected] of cases) {
      nav.pathname = pathname;
      for (const element of [React.createElement(Sidebar), React.createElement(BottomTabs)]) {
        expect(
          navAnchors(element)
            .filter((attrs) => attrs.includes("font-bold"))
            .map(hrefOf),
          `${pathname} 下的高亮项`,
        ).toEqual([expected]);
      }
    }
  });
});
