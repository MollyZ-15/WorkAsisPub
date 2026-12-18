import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import HabitsWorkspace from "@/components/habits/HabitsWorkspace";
vi.mock("next/navigation", () => ({ usePathname: () => "/",  useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("swr", () => ({ default: () => ({ data: { habits: [{ id: "h_old00001", name: "old", archived: true }, { id: "h_deleted1", name: "deleted", archived: true, deleted: true }] }, mutate: vi.fn() }), useSWRConfig: () => ({ mutate: vi.fn() }) }));
vi.mock("@/lib/hooks/useHabits", () => ({ useHabits: () => ({ habits: [{ id: "h_read0001", name: "read", icon: "book", freq: "daily", week: [], promptForNote: false, doneToday: false, streak: 0, monthRate: 0 }], check: vi.fn(), uncheck: vi.fn(), saveDefinition: vi.fn() }) }));
vi.mock("@/lib/hooks/useMedia", () => ({ useDayMedia: () => ({ media: [], upload: vi.fn() }) }));
it("shares active and archived management at full width with source-aware links", () => {
  const html = renderToStaticMarkup(React.createElement(HabitsWorkspace, { detailHref: name => `/habits/${name}?returnTo=%2Ftaskbook` }));
  expect(html).toMatch(/^<div class="w-full"/);
  expect(html).toContain("已归档");
  expect(html).toContain('href="/habits/h_old00001?returnTo=%2Ftaskbook"');
  expect(html).toContain('href="/habits/h_read0001?returnTo=%2Ftaskbook"');
  expect(html.match(/<section aria-labelledby="archived-habits"[^]*?<\/section>/)?.[0]).not.toContain("h_deleted1");
  expect(html).toContain("已删除习惯历史");
  expect(html).toContain('href="/habits/h_deleted1?returnTo=%2Ftaskbook"');
});
