import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import HabitCard from "@/components/habits/HabitCard";
import HabitFormDialog from "@/components/habits/HabitFormDialog";
import { safeHabitReturn } from "@/lib/habits/navigation";
import { SWRConfig } from "swr";
vi.mock("next/navigation", () => ({ usePathname: () => "/",  useRouter: () => ({ refresh: vi.fn() }) }));
const habit = { id: "h_read0001", name: "Read", icon: "book", freq: "daily" as const, doneToday: false, streak: 2, monthRate: 0.3, week: [false, false, false, false, false, false, false], promptForNote: false };
it("uses one stretched source-aware link without nesting action buttons", () => {
  const html = renderToStaticMarkup(React.createElement(SWRConfig, {
    value: { fallback: { "/api/quantities/definitions": { quantities: [{ id: "q_words001", name: "words" }] } } },
  }, React.createElement(HabitCard, { habit: { ...habit, quantity: "q_words001" }, photos: [], detailHref: "/habits/Read?returnTo=%2Ftaskbook", onToggle: vi.fn(), onEdit: vi.fn(), onSaveNote: vi.fn(), onUploadPhoto: vi.fn() })));
  expect(html).toContain('href="/habits/Read?returnTo=%2Ftaskbook"');
  expect(html).toContain("after:absolute");
  expect(html.match(/<a\b/g)).toHaveLength(1);
  expect(html.match(/<a\b[^]*?<\/a>/)?.[0]).not.toContain("<button");
  expect(html).toContain("words");
  expect(html).toContain("增加数量");
  expect(html).toContain("替换今日总量");
});
it("new forms default note prompting off and put save in a sticky header", () => {
  const html = renderToStaticMarkup(React.createElement(HabitFormDialog, { onClose: vi.fn(), onSave: vi.fn() }));
  expect(html).not.toContain('checked=""');
  expect(html).toContain("sticky top-0");
  expect(html.indexOf(">保存<")).toBeLessThan(html.indexOf("名称"));
  const legacy = renderToStaticMarkup(React.createElement(HabitFormDialog, { initial: { id: "h_read0001", name: "old" }, onClose: vi.fn(), onSave: vi.fn() }));
  expect(legacy).toContain('checked=""');
});
it("only accepts safe local taskbook return URLs and retains old sources", () => {
  expect(safeHabitReturn("home", null)).toBe("/");
  expect(safeHabitReturn("achievements", null)).toBe("/achievements");
  expect(safeHabitReturn(null, "/taskbook?scope=a%2Fb&month=2026-09")).toBe("/taskbook?scope=a%2Fb&month=2026-09");
  for (const url of ["https://evil.test", "//evil.test", "/taskbook/../evil", "/taskbook\\evil", "/taskbook%2f..", "/taskbook\n", "/other"]) expect(safeHabitReturn(null, url)).toBe("/taskbook?workspace=habits");
});
