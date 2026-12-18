import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { SWRConfig } from "swr";
import { expect, it, vi } from "vitest";
import SettingsPage from "@/app/(main)/settings/page";

vi.mock("next/navigation", () => ({
  usePathname: () => "/settings",
  useRouter: () => ({ refresh() {}, push() {} }),
}));
vi.mock("@/lib/hooks/useIntegrations", () => ({
  useIntegrations: () => ({
    isLoading: false,
    mutate: async () => {},
    cards: ["weread", "xunji", "fire", "bbdc", "calendar"].map(source => ({
      source, name: source === "weread" ? "微信读书" : source,
      configured: false, state: "unconfigured", message: "", lastSyncAt: null, hints: {},
    })),
  }),
}));

it("keeps one reading management card and summary in the settings layout", () => {
  const html = renderToStaticMarkup(React.createElement(SWRConfig, { value: {
    provider: () => new Map(),
    fallback: { "/api/library/progress": {
      state: { version: 1, binding: null, records: [], skipped: [], pending: 0 }, goals: [],
    } },
  } }, React.createElement(SettingsPage)));

  expect(html.match(/>微信读书<\/h2>/g)).toHaveLength(1);
  expect(html).not.toMatch(/>图书馆<\/h2>/);
  expect(html.match(/尚未绑定阅读目标/g)).toHaveLength(1);
  expect(html).not.toContain("预览历史补录");
});
