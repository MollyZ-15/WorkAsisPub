import React from "react";
import { createRoot } from "react-dom/client";
import GoalTaskTree, { type TreeDrop } from "@/components/taskbook/GoalTaskTree";
import type { TaskPlan } from "@/lib/taskbook/types";

const plans: TaskPlan[] = ["parent", "first", "second", "nested"].map((id) => ({
  id,
  title: id === "parent" ? "Parent plan" : id === "nested" ? "Nested child" : `${id} child`,
  notes: "",
  goal: null,
  parentId: id === "parent" ? null : id === "nested" ? "second" : "parent",
  state: "todo",
  schedule: { precision: "day", start: "2026-10-21", end: "2026-10-21" },
}));

declare global {
  interface Window { lastDrop?: TreeDrop; openedPlan?: string }
}

function PlanRow({ plan }: { plan: TaskPlan }) {
  return (
    <article
      data-plan-id={plan.id}
      draggable
      onDragStart={(event) => {
        event.dataTransfer.setData("application/x-taskbook-plan", plan.id);
        event.dataTransfer.effectAllowed = "move";
      }}
      className="group min-w-0 px-2 py-1"
    >
      <div className="flex min-h-8 items-center gap-1.5">
        <input aria-label={`${plan.title} 完成状态`} type="checkbox" className="size-3.5 shrink-0 accent-[var(--primary)]" />
        <button className="text-xs" onClick={() => { window.openedPlan = plan.id; }}>{plan.title}</button>
        <span className="rounded bg-[var(--muted)] px-1 text-[10px] text-[var(--muted-foreground)]">临时任务</span>
      </div>
    </article>
  );
}

createRoot(document.getElementById("root")!).render(
  <GoalTaskTree
    plans={plans}
    renderPlan={plan => <PlanRow plan={plan} />}
    renderDragPreview={plan => <><span aria-hidden="true" className="size-3.5 rounded-[4px] border border-[var(--muted-foreground)]" /><span className="min-w-0 flex-1 truncate text-xs">{plan.title}</span><span className="rounded bg-[var(--muted)] px-1 text-[10px] text-[var(--muted-foreground)]">临时任务</span></>}
    onTreeDrop={drop => { window.lastDrop = drop; }}
  />,
);
