import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import PeriodSummary from "@/components/taskbook/PeriodSummary";
import GoalJournal from "@/components/goals/GoalJournal";
import { periodSummary } from "@/lib/taskbook/summary";
vi.mock("next/navigation", () => ({ usePathname: () => "/",  useRouter: () => ({ refresh() {} }) }));

vi.mock("@/lib/hooks/useHabitPeriodSummary", () => ({ useHabitPeriodSummary: () => ({ data: { habits: [] } }) }));
vi.mock("swr", () => ({
  useSWRConfig: () => ({ mutate() {} }),
  default: () => ({ data: { entries: [{ source: "note", start: 0, date: "2026-09-16", excerpt: "Note", targets: ["Personal/Goals/Read.md"], measurements: [], editable: true }], series: [], nextOffset: null } }),
}));

it.each([
  ["#eef2ff:#123456", "color:#123456;background:#eef2ff"],
  ["green", "color:#2F9E63;background:#DCF5E5"],
  [undefined, "color:#8B5CF6;background:#F3E8FF"],
])("colors period contribution labels with tint %s", (tint, colors) => {
  const summary = periodSummary([], { from: "2026-09-01", to: "2026-09-30" });
  summary.goalGains = [{ goalRel: "g", source: "quantity:pages", kind: "quantity", value: 5, unit: "pages" }];
  const html = renderToStaticMarkup(React.createElement(PeriodSummary, {
    summary, view: "month", onPickDate() {}, goalNames: { g: "Read" }, goalTints: { g: tint },
  }));
  expect(html.match(/<li[^>]*>Read \+5pages/)?.[0]).toContain(colors);
});

it("colors journal goal navigation labels with the goal's saved tint", () => {
  const html = renderToStaticMarkup(React.createElement(GoalJournal, {
    presentation: "taskbook", hideComposer: true, onGoalNavigate() {},
    goalTargets: { "Personal/Goals/Read.md": { id: "g", title: "Read", iconTint: "#eef2ff:#123456" } },
  }));
  expect(html.match(/<button[^>]*>Read<\/button>/)?.[0]).toContain("color:#123456;background:#eef2ff");
});
