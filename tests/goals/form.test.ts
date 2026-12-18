import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { it, expect, vi, beforeEach } from "vitest";
import GoalFormDialog from "@/components/goals/GoalFormDialog";
import { SWRConfig } from "swr";
vi.mock("next/navigation", () => ({ usePathname: () => "/",  useRouter: () => ({ refresh() {} }) }));

const habitState = { habits: [] as Array<{ id: string; name: string; freq?: "daily" | number }>, definitions: [] as Array<{ id: string; name: string; freq: number; archived: boolean }> };
vi.mock("@/lib/hooks/useHabits", () => ({
  useHabits: () => ({ habits: habitState.habits, definitions: habitState.definitions, saveDefinition: vi.fn() }),
}));

beforeEach(() => {
  habitState.habits = [];
  habitState.definitions = [];
});
it.each([48, 4.8, 0.012, 1])("edits overall quantity target %s without allocation controls", target => {
  const html = renderToStaticMarkup(React.createElement(GoalFormDialog, {
    categories: [], onClose() {}, async onSave() {},
    initial: {
      rel: "goal.md", year: 2026, title: "Quantity", status: "active",
      start: "2026-01-01", end: "2026-12-31", taskbookPolicy: "v1",
      metric: { source: "quantity:q_saving01", target },
      progress: { value: 0, current: 0, target },
    },
  }));
  expect(html).not.toContain("配额");
  expect(html).not.toContain("重新分配");
  expect(html).toContain(`value="${target}"`);
});
it("renders a computed read-only target using the current period and habit frequency", () => {
  const render = (end: string) => renderToStaticMarkup(React.createElement(GoalFormDialog, {
    categories: [], onClose() {}, async onSave() {},
    initial: { rel: "g", year: 2026, title: "Read", status: "active", start: "2026-09-01", end,
      metric: { source: "habit:h_readbook", target: 99 }, progress: { value: 0, current: 0, target: 99 } },
  }));
  habitState.habits = [{ id: "h_readbook", name: "Read", freq: 3 }];
  expect(render("2026-09-10")).toMatch(/<input[^>]*readonly=""[^>]*value="5"/i);
  expect(render("2026-09-14")).toMatch(/<input[^>]*readonly=""[^>]*value="6"/i);
  habitState.habits[0].freq = "daily";
  expect(render("2026-09-14")).toMatch(/<input[^>]*readonly=""[^>]*value="14"/i);
  habitState.habits = [];
  habitState.definitions = [{ id: "h_readbook", name: "Read", freq: 3, archived: true }];
  expect(render("2026-09-10")).toMatch(/<input[^>]*readonly=""[^>]*value="5"/i);
});
it("offers deletion only while editing the original goal", () => {
  const props = { categories: [], onClose() {}, async onSave() {} };
  expect(renderToStaticMarkup(React.createElement(GoalFormDialog, props))).not.toContain("删除目标");
  const html = renderToStaticMarkup(React.createElement(GoalFormDialog, { ...props, initial: { rel: "g", year: 2026, title: "Read", status: "active", progress: { value: 0, current: 0, target: 0 } } }));
  expect(html).toContain("删除目标");
});
it("retains an unavailable current habit as a disabled selected option, not a new choice", () => {
  const html = renderToStaticMarkup(React.createElement(GoalFormDialog, {
    initial: { rel: "Personal/Goals/2026/Read.md", year: 2026, title: "Read", status: "active",
      metric: { source: "habit:h_deleted1", target: 12 }, progress: { value: 0, current: 0, target: 12 } },
    categories: [], onClose() {}, async onSave() {},
  }));
  expect(html).toMatch(/<option[^>]*value="h_deleted1"[^>]*selected=""/);
  expect(html).toMatch(/<option[^>]*disabled=""[^>]*value="h_deleted1"/);
});

it("shows unknown source unchanged rather than manual and renders primary actions before fields", () => {
  const html = renderToStaticMarkup(React.createElement(GoalFormDialog, {
    initial: { rel: "Personal/Goals/2026/Read.md", year: 2026, title: "Read", status: "active", body: "", metric: { source: "external:custom", target: 12 }, progress: { value: 0, current: 0, target: 12 } },
    categories: [], onClose() {}, async onSave() {},
  }));
  expect(html).toContain("尚未接入");
  expect(html).not.toContain("external:custom");
  expect(html).not.toContain('type="range"');
  expect(html.indexOf(">保存<")).toBeLessThan(html.indexOf('id="goal-category"'));
  expect(html.indexOf(">取消<")).toBeLessThan(html.indexOf('id="goal-category"'));
  expect(html).toContain("sticky");
});

it("新建表单:优先级星级与周期日期框常驻,无折叠开关", () => {
  const html = renderToStaticMarkup(React.createElement(GoalFormDialog, {
    categories: [], onClose() {}, async onSave() {},
  }));
  expect(html).toContain('aria-label="优先级 1 星"');
  expect(html).toContain('aria-label="优先级 3 星"');
  expect(html).not.toContain("设置优先级");
  expect(html).not.toContain("自定义周期");
  const year = new Date().getFullYear();
  expect(html).toContain(`value="${year}-01-01"`);
  expect(html).toContain(`value="${year}-12-31"`);
  expect(html).not.toContain("每月配额预览");
});

it("新建表单不渲染贡献来源配置", () => {
  habitState.habits = [{ id: "h_meditate", name: "冥想" }, { id: "h_readbook", name: "阅读" }];
  const html = renderToStaticMarkup(React.createElement(GoalFormDialog, {
    categories: [], onClose() {}, async onSave() {},
  }));
  expect(html).not.toContain("贡献来源");
  expect(html).not.toContain("贡献数量名");
  expect(html).not.toContain("贡献事件类型");
});

it("编辑时周期与优先级回显", () => {
  const html = renderToStaticMarkup(React.createElement(GoalFormDialog, {
    initial: {
      rel: "Personal/Goals/2026/Read.md", year: 2026, title: "Read", status: "active", body: "",
      metric: { source: "habit:h_readbook", target: 12 },
      priority: 2, start: "2026-03-01", end: "2026-09-30",
      progress: { value: 0, current: 0, target: 12 },
    },
    categories: [], onClose() {}, async onSave() {},
  }));
  expect(html).toContain('value="2026-03-01"');
  expect(html).toContain('value="2026-09-30"');
  expect(html).toContain('aria-label="优先级 2 星"');
});

it("quantity shows its owned unit without a shared picker; event source displays its type", () => {
  const quantityHtml = renderToStaticMarkup(React.createElement(SWRConfig, {
    value: { fallback: { "/api/quantities/definitions": { quantities: [
      { id: "q_saving01", name: "savings_personal", unit: "yuan" },
      { id: "q_saving02", name: "savings_shared" },
    ] } } },
  }, React.createElement(GoalFormDialog, {
    initial: {
      rel: "Personal/Goals/2026/Save.md", year: 2026, title: "Save", status: "active", body: "",
      metric: { source: "quantity:q_saving01", target: 120000 },
      progress: { value: 0, current: 0, target: 120000 },
    },
    categories: [], onClose() {}, async onSave() {},
  })));
  expect(quantityHtml).toContain('value="yuan"');
  expect(quantityHtml).not.toContain('aria-label="数量定义"');

  const eventHtml = renderToStaticMarkup(React.createElement(GoalFormDialog, {
    initial: {
      rel: "Personal/Goals/2026/Trip.md", year: 2026, title: "Trip", status: "active", body: "",
      metric: { source: "event:travel" },
      progress: { value: 0, current: 0, target: 0 },
    },
    categories: [], onClose() {}, async onSave() {},
  }));
  expect(eventHtml).toContain('value="travel"');
});

it("resolves retained mixed sources without replacing the saved metric", () => {
  const metric = { source: "habit:h_readbook + quantity:q_saving01", target: 12 };
  const html = renderToStaticMarkup(React.createElement(SWRConfig, {
    value: { fallback: {
      "/api/habits/definitions": { habits: [{ id: "h_readbook", name: "Reading" }] },
      "/api/quantities/definitions": { quantities: [{ id: "q_saving01", name: "Savings" }] },
    } },
  }, React.createElement(GoalFormDialog, {
    initial: { rel: "goal.md", year: 2026, title: "Read", status: "active", metric, progress: { value: 0, current: 0, target: 12 } },
    categories: [], onClose() {}, async onSave() {},
  })));
  expect(html).toContain("Reading + Savings");
  expect(html).not.toContain("h_readbook");
  expect(html).not.toContain("q_saving01");
  expect(metric.source).toBe("habit:h_readbook + quantity:q_saving01");
});
