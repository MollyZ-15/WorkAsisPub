import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { type WallFilter, type WallItem } from "@/lib/achievements/view";
import { wallDomain } from "@/lib/mode";
import { textImage } from "@/lib/achievements/image";

/**
 * 成就墙的分流显示与「全部显示」(spec work-mode/domain-isolation)。
 *
 * 仓库没有 DOM 测试环境(未装测试库),所以点不动按钮:这里断言的是
 * 页面交给数据层的筛选值、以及各状态下的渲染结果,点击所委托的纯函数
 * `wallDomain` 单独测。
 */

const nav = vi.hoisted(() => ({ pathname: "/achievements" }));
vi.mock("next/navigation", () => ({
  usePathname: () => nav.pathname,
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));

/** 页面每次渲染交给 useAchievements 的筛选值。 */
const seen = vi.hoisted(() => ({ filters: [] as WallFilter[], hidden: 0, items: [] as WallItem[] }));
vi.mock("@/lib/hooks/useAchievements", () => ({
  useAchievementDefaultColor: () => ({ data: { nextColor: "purple" }, error: undefined }),
  useAchievements: (filter: WallFilter) => {
    seen.filters.push(filter);
    return {
      items: seen.items,
      hiddenByDomain: seen.hidden,
      isLoading: false,
      add: vi.fn(),
    };
  },
}));

import AchievementsPage from "@/app/(main)/achievements/page";
import AchievementCard from "@/components/achievements/AchievementCard";

function item(title: string, domain: "life" | "work"): WallItem {
  return {
    kind: "achievement",
    rel: `Personal/Achievements/${title}.md`,
    title,
    date: "2026-09-12",
    type: "manual",
    note: "",
    body: "",
    image: textImage(title),
    domain,
  };
}

function render(): string {
  return renderToStaticMarkup(React.createElement(AchievementsPage));
}

/** 页面最后一次交给数据层的筛选值。 */
function lastFilter(): WallFilter {
  const filter = seen.filters.at(-1);
  if (filter === undefined) throw new Error("页面没有请求成就墙");
  return filter;
}

beforeEach(() => {
  nav.pathname = "/achievements";
  seen.filters = [];
  seen.hidden = 0;
  seen.items = [];
});

describe("wallDomain", () => {
  it("默认给当前模式,全部显示才给 all", () => {
    expect(wallDomain(false, "life")).toBe("life");
    expect(wallDomain(false, "work")).toBe("work");
    expect(wallDomain(true, "life")).toBe("all");
    expect(wallDomain(true, "work")).toBe("all");
  });
});

describe("成就墙默认分流", () => {
  it("默认按当前模式取数", () => {
    render();
    expect(lastFilter().domain).toBe("life");
  });

  it("工作模式下打开就取工作域", () => {
    nav.pathname = "/work/achievements";
    render();
    expect(lastFilter().domain).toBe("work");
  });

  it("被挡掉条目时说明还有多少条,并给出全部显示入口", () => {
    seen.hidden = 3;
    const html = render();
    expect(html).toContain("另一个模式还有 3 条成就");
    expect(html).toContain("显示两种模式");
  });

  it("没有条目被挡掉时不提这件事", () => {
    seen.hidden = 0;
    expect(render()).not.toContain("另一个模式还有");
  });

  it("当前模式的条目全被筛掉时不说「还没有成就」", () => {
    seen.hidden = 2;
    const html = render();
    expect(html).toContain("只有另一个模式的成就");
    expect(html).not.toContain("还没有成就");
  });
});

describe("成就墙旅行足迹", () => {
  it("在生活成就墙顶部显示旅行足迹，位于成就筛选之前", () => {
    seen.items = [item("周末露营", "life")];
    const sections = render().match(/<h1\b|id="travel"|aria-label="搜索成就"/g);
    expect(sections).toEqual(['<h1', 'id="travel"', 'aria-label="搜索成就"']);
  });

  it("工作成就墙不挂载旅行足迹", () => {
    nav.pathname = "/work/achievements";
    expect(render()).not.toContain('id="travel"');
  });
});

describe("跨域查看时的归属标识", () => {
  it("默认视图不挂模式标签", () => {
    const html = renderToStaticMarkup(
      React.createElement(AchievementCard, {
        item: item("周末露营", "life"),
        tint: "#F3E8FF",
        onOpen() {},
      }),
    );
    expect(html).not.toContain("生活 ·");
    expect(html).not.toContain("工作 ·");
  });

  it.each([
    ["life", "生活"],
    ["work", "工作"],
  ] as const)("全部显示时 %s 条目标出「%s」", (domain, label) => {
    const html = renderToStaticMarkup(
      React.createElement(AchievementCard, {
        item: item("交付上线", domain),
        tint: "#F3E8FF",
        onOpen() {},
        showDomain: true,
      }),
    );
    expect(html).toContain(`title="${label} · 手动记录"`);
  });
});
