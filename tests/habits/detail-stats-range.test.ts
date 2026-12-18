import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import LogList from "@/components/habits/detail/LogList";

const useSWRMock = vi.hoisted(() =>
  vi.fn((..._args: unknown[]) => ({
    data: undefined,
    error: undefined,
    isLoading: false,
  })),
);
vi.mock("swr", () => ({
  default: useSWRMock,
  useSWRConfig: () => ({ mutate: vi.fn() }),
}));
vi.mock("next/navigation", () => ({
  usePathname: () => "/",
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));

import { useHabitDetail } from "@/lib/hooks/useHabitDetail";

it("the whole row is the edit affordance; no pencil button remains", () => {
  const html = renderToStaticMarkup(
    React.createElement(LogList, {
      history: [{ date: "2026-09-05", done: true, note: "" }],
      photoDates: new Set<string>(),
      onSaveNote: async () => {},
    }),
  );
  // 整行可点（li 可聚焦、带编辑标签），不再有铅笔按钮
  expect(html).not.toContain(">纠正");
  expect(html).not.toContain("<button");
  expect(html).toContain('tabindex="0"');
  expect(html).toContain('aria-label="编辑 2026-09-05 记录"');
});

it("log rows say 未完成 without the redundant 已有记录 parenthetical", () => {
  const html = renderToStaticMarkup(
    React.createElement(LogList, {
      history: [{ date: "2026-09-05", done: false, note: "" }],
      photoDates: new Set<string>(),
    }),
  );
  expect(html).toContain(">未完成<");
  expect(html).not.toContain("已有记录");
});

it("habit detail keeps previous data while a new stats range loads, avoiding a full-page flash", () => {
  function Probe() {
    useHabitDetail("h1", "month");
    return null;
  }
  renderToStaticMarkup(React.createElement(Probe));
  const detailCall = useSWRMock.mock.calls.find(
    ([key]) => typeof key === "string" && key.includes("/api/habits/h1"),
  );
  expect(detailCall?.[2]).toMatchObject({ keepPreviousData: true });
});

it("habit detail key carries the browsed-month anchor so stats can follow the calendar", () => {
  function Probe() {
    useHabitDetail("h1", "month", "2026-09");
    return null;
  }
  renderToStaticMarkup(React.createElement(Probe));
  const detailCall = useSWRMock.mock.calls.find(
    ([key]) => typeof key === "string" && key.includes("/api/habits/h1"),
  );
  expect(detailCall?.[0]).toContain("anchor=2026-09");
});
