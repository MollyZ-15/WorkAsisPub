import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import AchievementFormDialog from "@/components/achievements/AchievementFormDialog";

const { useGoals } = vi.hoisted(() => ({ useGoals: vi.fn() }));
vi.mock("@/lib/hooks/useGoals", () => ({ useGoals }));
vi.mock("@/lib/hooks/useAchievements", () => ({
  useAchievementDefaultColor: () => ({ data: { nextColor: "purple" } }),
}));
vi.mock("swr", () => ({ default: () => ({ data: { habits: [] } }) }));
vi.mock("@/components/achievements/ImageEditor", () => ({ default: () => null }));

it.each(["life", "work"] as const)("offers existing %s goals in the achievement form", (domain) => {
  useGoals.mockReturnValue({ goals: [
    { rel: `${domain}/2026/目标.md`, title: "已有目标", year: 2026 },
  ], isLoading: false });
  const html = renderToStaticMarkup(createElement(AchievementFormDialog, {
    domain, onClose: () => {}, onSave: async () => {},
  }));
  expect(useGoals).toHaveBeenLastCalledWith(domain);
  expect(html).toContain(`<option value="${domain}/2026/目标.md">已有目标（2026）</option>`);
  expect(html).toContain("手动填写");
  expect(html).toContain("不关联");
});
