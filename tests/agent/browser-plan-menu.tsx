import React from "react";
import { createRoot } from "react-dom/client";
import PlanMenu from "@/components/taskbook/PlanMenu";
import type { TaskPlan } from "@/lib/taskbook/types";

declare global {
  interface Window {
    __writes: unknown[];
    __edits: string[];
  }
}

window.__writes = [];
window.__edits = [];

const plan: TaskPlan = {
  id: "p1",
  goal: null,
  parentId: null,
  title: "池里来的事",
  notes: "",
  schedule: { precision: "day", start: "2026-09-14", end: "2026-09-14" },
  state: "todo",
  origin: "quick",
  fromPool: true,
};

function App() {
  return (
    <div style={{ padding: 40 }}>
      <p id="outside">外侧空白</p>
      <PlanMenu
        plan={plan}
        derived={false}
        busy={false}
        compact={false}
        onWrite={(command) => window.__writes.push(command)}
        onEdit={(p) => window.__edits.push(p.id)}
      />
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
