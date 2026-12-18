import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ChatFab from "@/components/shell/ChatFab";
vi.mock("next/navigation", () => ({ usePathname: () => "/" }));
beforeEach(() => vi.stubGlobal("React", React));
afterEach(() => vi.unstubAllGlobals());
it("renders an enabled entry from the server snapshot before the config fetch completes", () => {
  const html = renderToStaticMarkup(
    React.createElement(ChatFab, { initialEnabled: true }),
  );
  expect(html).toContain('aria-label="打开 AI"');
});
it("keeps a disabled entry hidden", () => {
  expect(
    renderToStaticMarkup(
      React.createElement(ChatFab, { initialEnabled: false }),
    ),
  ).toBe("");
});
