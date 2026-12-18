import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { useHabits } from "@/lib/hooks/useHabits";
import { useHabitDetail } from "@/lib/hooks/useHabitDetail";
import HabitsCard from "@/components/dashboard/HabitsCard";

const fixture = vi.hoisted(() => ({
  defs: [
    { id: "h_read0001", name: "Read", weekdays: [0, 4], promptForNote: false },
    { id: "h_bill0001", name: "Bills", monthdays: [28, 30, 31], promptForNote: false },
    { id: "h_flex0001", name: "Flex", freq: { type: "weekly", count: 2 }, promptForNote: false },
  ],
}));
vi.mock("next/navigation", () => ({ usePathname: () => "/",  useRouter: () => ({ refresh() {} }) }));
vi.mock("swr", () => ({
  useSWRConfig: () => ({ mutate: vi.fn() }),
  default: (key: string) => {
    if (key === "/api/habits/definitions") return { data: { habits: fixture.defs } };
    if (key.startsWith("/api/habits/h_")) return { data: { id: "h_bill0001", name: "Bills", freq: "daily" } };
    return { data: { habits: fixture.defs.map(def => ({ id: def.id, name: def.name, icon: "book", freq: "daily", doneToday: false, streak: 1, monthRate: 1, week: [], promptForNote: false })) } };
  },
}));
it("home retains non-due habits with weak emphasis and enabled check buttons", () => {
  const html = renderToStaticMarkup(React.createElement(HabitsCard, { date: "2026-02-24", week: [], total: 0 }));
  expect(html).toContain("Read");
  expect(html).toContain("非到期日");
  expect(html).toContain("opacity-60");
  const toggle = html.match(/<button[^>]*aria-label="打卡：Read"[^>]*>/)?.[0];
  expect(toggle).toBeDefined();
  expect(toggle).not.toContain('disabled=""');
});
it("list and detail editing receive the actual fixed definition, not a daily fallback", () => {
  let list: ReturnType<typeof useHabits> | undefined;
  let detail: ReturnType<typeof useHabitDetail> | undefined;
  function Probe() { list = useHabits("2026-02-24"); detail = useHabitDetail("h_bill0001", "month"); return null; }
  renderToStaticMarkup(React.createElement(Probe));
  expect(list!.habits[0]).toMatchObject({ weekdays: [0, 4] });
  expect(detail!.detail).toMatchObject({ monthdays: [28, 30, 31] });
});
