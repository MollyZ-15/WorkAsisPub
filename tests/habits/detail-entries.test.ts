import React from "react";
import dayjs from "dayjs";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import CheckInCalendar from "@/components/habits/detail/CheckInCalendar";
import LogList from "@/components/habits/detail/LogList";

vi.mock("next/navigation", () => ({ usePathname: () => "/",  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));

it("calendar keeps check-in buttons without day-page links below them", () => {
  const html = renderToStaticMarkup(
    React.createElement(CheckInCalendar, {
      history: [{ date: dayjs().format("YYYY-MM-DD"), done: true, note: "" }],
      onToggle: vi.fn(),
    }),
  );
  expect(html).not.toContain("<a ");
  expect(html).not.toContain("跳转当日安排");
  expect(html).toContain("已打卡，点击取消");
});

it("log list dates link to the day page", () => {
  const html = renderToStaticMarkup(
    React.createElement(LogList, {
      history: [{ date: "2026-09-05", done: true, note: "读完一章" }],
      photoDates: new Set<string>(),
    }),
  );
  expect(html).toContain('href="/taskbook?date=2026-09-05&amp;tier=day"');
  expect(html).toContain("读完一章");
});
