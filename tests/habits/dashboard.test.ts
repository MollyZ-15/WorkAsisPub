import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import HabitsCard from "@/components/dashboard/HabitsCard";
import WeekRhythm from "@/components/dashboard/WeekRhythm";
import { useHabits } from "@/lib/hooks/useHabits";

vi.mock("@/lib/hooks/useHabits", () => ({ useHabits: vi.fn() }));

const week = [
  { date: "2026-09-07", count: 1, isToday: false, isFuture: false },
  { date: "2026-09-08", count: 0, isToday: true, isFuture: false },
  { date: "2026-09-09", count: 0, isToday: false, isFuture: true },
];

describe("dashboard habit dates", () => {
  it("links empty habits to the habit management page", () => {
    vi.mocked(useHabits).mockReturnValue({
      habits: [], definitions: [], isLoading: false, error: undefined,
      check: vi.fn(), uncheck: vi.fn(), saveNote: vi.fn(), saveDefinition: vi.fn(),
    });
    const html = renderToStaticMarkup(React.createElement(HabitsCard, {
      date: "2026-09-08", week, total: 0,
    }));
    expect(html).toContain('href="/habits"');
    expect(html).toContain("习惯打卡页");
    expect(html).not.toContain("habits.json");
    expect(useHabits).toHaveBeenCalledWith("2026-09-08");
  });

  it("renders selectable past dates, marks selection and disables future dates", () => {
    const html = renderToStaticMarkup(React.createElement(WeekRhythm, {
      days: week, total: 2, selectedDate: "2026-09-07", onSelect: vi.fn(),
    }));
    const buttons = html.match(/<button\b[^>]*>/g)!;
    expect(buttons).toHaveLength(3);
    expect(buttons[0]).toContain('aria-pressed="true"');
    expect(buttons[0]).not.toContain("disabled");
    expect(buttons[1]).toContain('aria-pressed="false"');
    expect(buttons[2]).toContain('disabled=""');
    expect(html).toContain("09-07");
  });

  it("locks date switching while a check-in or its note is pending", () => {
    const html = renderToStaticMarkup(React.createElement(WeekRhythm, {
      days: week, total: 2, selectedDate: "2026-09-08", disabled: true,
    }));
    expect(html.match(/disabled=""/g)).toHaveLength(3);
  });
});
