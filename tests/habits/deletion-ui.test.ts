import React from "react";
import { renderToStaticMarkup as render } from "react-dom/server";
import { expect, it, vi } from "vitest";
import dayjs from "dayjs";
import HabitFormDialog from "@/components/habits/HabitFormDialog";
import HabitNoteDialog from "@/components/habits/HabitNoteDialog";
import QuantityEntry from "@/components/habits/QuantityEntry";
import CheckInCalendar from "@/components/habits/detail/CheckInCalendar";
import LogList from "@/components/habits/detail/LogList";
vi.mock("next/navigation", () => ({ usePathname: () => "/",  useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/lib/hooks/useHabits", () => ({ useHabits: () => ({ saveNote: vi.fn() }) }));
const history = [{ date: dayjs().startOf("month").format("YYYY-MM-DD"), done: false, note: "old note" }];
it("offers deletion only for persisted definitions", () => {
  const props = { onClose: vi.fn(), onSave: vi.fn() };
  expect(render(React.createElement(HabitFormDialog, props))).not.toContain("删除习惯");
  expect(render(React.createElement(HabitFormDialog, { ...props, initial: { id: "h_old", name: "Old" } }))).toContain("删除习惯");
});
it("prefills correction notes and permits clearing without claiming completion", () => {
  const html = render(React.createElement(HabitNoteDialog, { habitId: "h_old", displayName: "Old", date: history[0].date, initialNote: "old note", editing: true, onClose: vi.fn() }));
  expect(html).toContain("old note</textarea>");
  expect(html).not.toContain("打卡成功");
  const empty = render(React.createElement(HabitNoteDialog, { habitId: "h_old", displayName: "Old", date: history[0].date, editing: true, onClose: vi.fn() }));
  expect(empty.match(/<button type="submit"[^>]*>/)?.[0]).not.toContain('disabled=""');
});
it("keeps undone dates in the log with explicit dated edit controls", () => {
  const html = render(React.createElement(LogList, { history, photoDates: new Set<string>(), onSaveNote: async () => {} }));
  expect(html).toContain(history[0].date);
  expect(html).toContain("未完成");
  expect(html).toContain(`编辑 ${history[0].date} 记录`);
});
it("distinguishes absent calendar days from false and keeps navigation keyboard accessible", () => {
  const html = render(React.createElement(CheckInCalendar, { history, deleted: true, recordDates: [history[0].date], onToggle: vi.fn() }));
  expect(html).toContain("已有记录，未完成");
  expect(html).toContain("未记录，不可新增");
  expect(html).not.toContain('tabindex="-1"');
});
it("historical quantity corrections replace existing totals and lock source totals", () => {
  const props = { name: "q_old", date: history[0].date, total: 0, historicalHabitId: "h_old" };
  const html = render(React.createElement(QuantityEntry, props));
  expect(html).not.toContain("增加数量");
  expect(html).toContain('value="0"');
  expect(html).toContain("其他目标");
  const locked = render(React.createElement(QuantityEntry, { ...props, sourceManaged: true }));
  expect(locked).not.toContain("<input");
  expect(locked).toContain("来源");
});
