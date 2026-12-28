import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { SWRConfig } from "swr";
import { expect, it, vi } from "vitest";
import SettingsPage from "@/app/(main)/settings/page";
import { ExtensionsPanel, activeExtensionSources, readExtensionEntries } from "@/components/settings/SettingsCenter";

vi.mock("next/navigation", () => ({
  usePathname: () => "/settings",
  useRouter: () => ({ refresh() {}, push() {} }),
}));
vi.mock("@/lib/hooks/useIntegrations", () => ({
  useIntegrations: () => ({
    isLoading: false,
    mutate: async () => {},
    cards: ["weread", "xunji", "bbdc", "calendar"].map(source => ({
      source, name: source === "weread" ? "微信读书" : source,
      configured: false, state: "unconfigured", message: "", lastSyncAt: null, hints: {},
    })),
  }),
}));

it("defaults to general settings, not integration details", () => {
  const html=renderToStaticMarkup(React.createElement(SettingsPage));
  expect(html).toContain('aria-selected="true"');
  expect(html).toContain("个人资料");
  expect(html).toContain("功能扩展");
  expect(html).not.toContain(">微信读书</h2>");
  expect(html).not.toContain("预览历史补录");
});

it("makes integrations optional, with configured accounts retained", () => {
  const html=renderToStaticMarkup(React.createElement(ExtensionsPanel,{desktop:true}));
  expect(html).toContain("我的扩展");
  expect(html).toContain("可选应用");
  expect(html).toContain("本地版关闭所有自动同步任务");
  expect(html).toContain('data-extension-add="weread"');
  expect(html).not.toContain(">微信读书</h2>");
  const card={source:"weread" as const,name:"微信读书",configured:true,state:"ok" as const,message:"",lastSyncAt:null,hints:{}};
  expect(activeExtensionSources([card],[])).toEqual(["weread"]);
  expect(activeExtensionSources([card],["calendar"])).toEqual(["weread","calendar"]);
  expect(readExtensionEntries('["xunji","xunji","bogus"]')).toEqual(["xunji"]);
  expect(readExtensionEntries("bad")).toEqual([]);
});
