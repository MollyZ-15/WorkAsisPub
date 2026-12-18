import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import HabitNoteDialog from "@/components/habits/HabitNoteDialog";

vi.mock("@/lib/hooks/useHabits", () => ({ useHabits: () => ({ check: vi.fn() }) }));

it("shows the habit display name rather than the check-in identifier", () => {
  const html = renderToStaticMarkup(React.createElement(HabitNoteDialog, {
    habitId: "h_12345678", displayName: "晨间阅读", date: "2026-09-14", onClose: vi.fn(),
  }));
  expect(html).toContain("晨间阅读，记录一下？");
  expect(html).not.toContain("h_12345678");
});
