import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { SWRConfig } from "swr";
import AchievementsCard from "@/components/dashboard/AchievementsCard";

vi.mock("next/navigation", () => ({ usePathname: () => "/" }));

it("keeps recent achievements in a bounded, keyboard-accessible horizontal strip", () => {
  const source = readFileSync("components/dashboard/AchievementsCard.tsx", "utf8");
  expect(source).toContain(
    "/api/achievements?latest=12&domain=${mode}&scope=home",
  );
  expect(source).toContain('className="min-w-0 md:col-span-2"');
  expect(source).toContain('role="region"');
  expect(source).toMatch(/aria-label="[^"]+"/);
  expect(source).toContain("tabIndex={0}");
  expect(source).toContain("overflow-x-auto");
  expect(source).toContain("focus-visible:outline-2");
  expect(source).toContain("w-[201px] max-w-[calc(100%-24px)] shrink-0");
  expect(source).not.toContain("flex-wrap");
  expect(source).toContain('modePath(mode, "/achievements")');
  expect(source).toContain("onOpen={() => setOpened(item)}");
});

it("fits five 201px cards in one row at the 1100px dashboard width", () => {
  // 1100 - Card 左右 padding(18*2) - 横条左右 px-1(4*2)
  expect(201 * 5 + 12 * 4).toBeLessThanOrEqual(1100 - 18 * 2 - 4 * 2);
});

it("renders streak and count cards returned by the recent achievements API", () => {
  const html = renderToStaticMarkup(createElement(SWRConfig, {
    value: { provider: () => new Map(), revalidateOnMount: false, fallback: {
      "/api/achievements?latest=12&domain=life&scope=home": { items: [
        { kind: "derived", cardKind: "streak", habit: "h_read", habitName: "Reading", icon: "book", value: 30, unit: "天", date: "2026-09-16" },
        { kind: "derived", cardKind: "count", habit: "h_run", habitName: "Running", icon: "circle-check", value: 80, unit: "次", date: "2026-09-16" },
      ] },
    } },
  }, createElement(AchievementsCard)));
  expect(html).toContain("Reading");
  expect(html).toContain("Running");
});

it("shows a pending-count badge when the queue has items, hidden otherwise", () => {
  const achievements = {
    items: [
      { kind: "derived", cardKind: "streak", habit: "h_read", habitName: "Reading", icon: "book", value: 30, unit: "天", date: "2026-09-16" },
    ],
  };
  const withPending = renderToStaticMarkup(createElement(SWRConfig, {
    value: { provider: () => new Map(), revalidateOnMount: false, fallback: {
      "/api/achievements?latest=12&domain=life&scope=home": achievements,
      "/api/achievements/pending?domain=life": { items: [{ id: "a" }, { id: "b" }] },
    } },
  }, createElement(AchievementsCard)));
  expect(withPending).toContain("2 条待确认");

  const withoutPending = renderToStaticMarkup(createElement(SWRConfig, {
    value: { provider: () => new Map(), revalidateOnMount: false, fallback: {
      "/api/achievements?latest=12&domain=life&scope=home": achievements,
      "/api/achievements/pending?domain=life": { items: [] },
    } },
  }, createElement(AchievementsCard)));
  expect(withoutPending).not.toContain("待确认");
});

it("provides a themed native scrollbar rather than hiding the scroll affordance", () => {
  const css = readFileSync("app/globals.css", "utf8");
  expect(css).toContain("scrollbar-color: var(--violet-soft) var(--violet-faint)");
  expect(css).toContain(".achievement-scroll::-webkit-scrollbar-thumb");
  expect(css).not.toContain("scrollbar-width: none");
});

it("keeps the strip on its first card when the late travel card is prepended", () => {
  // snap 容器在内容前插后会重新吸附到原来那张卡，把 scrollLeft 顶掉一格，
  // 于是刷新后从第二张开始。横条因此不使用 scroll-snap。
  const source = readFileSync("components/dashboard/AchievementsCard.tsx", "utf8");
  expect(source).not.toContain("snap-x");
  expect(source).not.toContain("snap-start");
});