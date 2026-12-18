import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import Timeline from "@/components/timeline/Timeline";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/timeline",
}));
vi.mock("swr", () => ({
  default: () => ({}),
  useSWRConfig: () => ({ mutate: vi.fn() }),
}));

it("diary view links to that day's check-ins and items", () => {
  const html = renderToStaticMarkup(
    React.createElement(Timeline, { initialDate: "2026-09-05" }),
  );
  expect(html).toContain("这天的打卡与事项");
  expect(html).toContain("/taskbook?date=2026-09-05&amp;tier=day");
});

it("week review links to the week's check-ins and items", () => {
  const html = renderToStaticMarkup(
    React.createElement(Timeline, {
      initialDate: "2026-09-14",
      initialId: "2026-09-W3",
    }),
  );
  expect(html).toContain("本周打卡与事项");
  expect(html).toContain("/taskbook?date=2026-09-14&amp;tier=week");
});

it("month review links to the month's check-ins and items", () => {
  const html = renderToStaticMarkup(
    React.createElement(Timeline, {
      initialDate: "2026-09-14",
      initialId: "2026-09",
    }),
  );
  expect(html).toContain("本月打卡与事项");
  expect(html).toContain("/taskbook?date=2026-09-01&amp;tier=month");
});

it("year review has no check-in link", () => {
  const html = renderToStaticMarkup(
    React.createElement(Timeline, {
      initialDate: "2026-09-14",
      initialId: "2026",
    }),
  );
  expect(html).not.toContain("打卡与事项");
  expect(html).not.toContain("/taskbook?date=");
});

