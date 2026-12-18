import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import GoalFormDialog from "@/components/goals/GoalFormDialog";
vi.mock("next/navigation", () => ({ usePathname: () => "/",  useRouter: () => ({ refresh() {} }) }));
vi.mock("@/lib/hooks/useHabits", () => ({ useHabits: () => ({ habits: [], definitions: [] }) }));

it("renders direct quantity unit and negative permission fields without a definition picker", () => {
  const html = renderToStaticMarkup(React.createElement(GoalFormDialog, {
    categories: [], onClose() {}, async onSave() {},
    initial: { rel: "Personal/Goals/2026/Save.md", title: "Save", year: 2026, status: "active", metric: { source: "quantity:q_saving01", target: 100 }, progress: { value: 0, current: 0, target: 100 } },
  }));
  expect(html).toContain('id="goal-quantity-unit"');
  expect(html).toContain("允许负数新增");
  expect(html).toContain("目标值(周期内)");
  expect(html).not.toContain('aria-label="数量定义"');
});
