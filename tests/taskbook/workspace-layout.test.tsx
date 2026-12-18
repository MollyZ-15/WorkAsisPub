import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import MainShell from "@/components/shell/MainShell";
import BottomTabs from "@/components/shell/BottomTabs";
import { readFileSync } from "node:fs";
it("declares the layout client boundary before imports for the Next compiler", () => {
  expect(readFileSync("components/shell/MainShell.tsx", "utf8").trimStart().startsWith('"use client";')).toBe(true);
});
const state = vi.hoisted(() => ({ pathname: "/taskbook" }));
vi.mock("next/navigation", () => ({ usePathname: () => state.pathname }));
vi.mock("@/components/shell/Sidebar", () => ({ default: () => null }));
vi.mock("@/components/shell/ChatFab", () => ({ default: () => null }));
it.each(["/taskbook", "/work/taskbook"])("keeps %s aligned on desktop with taskbook-specific narrow spacing", (pathname) => {
  state.pathname = pathname;
  const taskbook = renderToStaticMarkup(<MainShell initialAiEnabled={false}>content</MainShell>);
  for (const value of ["px-[14px]", "md:px-8", "pb-[200px]", "md:pb-[130px]"]) expect(taskbook).toContain(value);
  state.pathname = "/gallery";
  const other = renderToStaticMarkup(<MainShell initialAiEnabled={false}>content</MainShell>);
  expect(other).toContain("md:px-8");
  expect(other).toContain("px-5 pb-40 md:pb-8");
  expect(other).not.toContain("pb-[200px]");
});
it("allows every bottom tab to shrink inside narrow screens", () => {
  const html = renderToStaticMarkup(React.createElement(BottomTabs));
  expect(html).not.toContain("min-w-[56px]");
  expect(html.match(/<a[^>]*>/g)?.every(link => link.includes("min-w-0"))).toBe(true);
});
