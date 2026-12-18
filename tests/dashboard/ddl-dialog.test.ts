import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import PlanDialog from "@/components/taskbook/PlanDialog";
it("does not offer a DDL toggle for existing plans", () => {
  const html = renderToStaticMarkup(React.createElement(PlanDialog, { plan: { id: "p", title: "Exam", notes: "", goal: null, parentId: null, state: "todo", schedule: { precision: "none" } }, onClose() {}, async onSave() {} }));
  expect(html).not.toContain('aria-label="DDL"');
  expect(html).not.toContain('checked=""');
});
