import React from "react";
import { createRoot } from "react-dom/client";
import { SWRConfig } from "swr";
import dayjs from "dayjs";
import PlanMenu from "@/components/taskbook/PlanMenu";
import PlanDialog from "@/components/taskbook/PlanDialog";
import TodayPlansCard from "@/components/dashboard/TodayPlansCard";
import type { TaskPlan } from "@/lib/taskbook/types";

declare global {
  interface Window {
    writes: unknown[];
    saved: unknown[];
  }
}
window.writes = [];
window.saved = [];

const tomorrow = dayjs().add(1, "day").format("YYYY-MM-DD");
const yesterday = dayjs().subtract(1, "day").format("YYYY-MM-DD");
const threeDaysAgo = dayjs().subtract(3, "day").format("YYYY-MM-DD");

function plan(schedule: TaskPlan["schedule"], id = "p1"): TaskPlan {
  return { id, title: "示例任务", notes: "", goal: null, parentId: null, state: "todo", schedule };
}

const fixtures: Record<string, TaskPlan> = {
  day: plan({ precision: "day", start: "2026-09-15", end: "2026-09-15" }),
  range: plan({ precision: "day", start: "2026-09-15", end: "2026-09-17" }),
  month: plan({ precision: "month", start: "2026-09", end: "2026-10" }),
  none: plan({ precision: "none" }),
  tomorrow: plan({ precision: "day", start: tomorrow, end: tomorrow }),
  overdue: plan({ precision: "day", start: yesterday, end: yesterday }),
  overduerange: plan({ precision: "day", start: threeDaysAgo, end: yesterday }),
  done: { ...plan({ precision: "day", start: "2026-09-15", end: "2026-09-15" }), state: "done" },
};

function App() {
  const mode = new URLSearchParams(location.search).get("fixture") ?? "day";
  if (mode === "card") {
    return (
      <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0, shouldRetryOnError: false }}>
        <TodayPlansCard date={dayjs().format("YYYY-MM-DD")} />
      </SWRConfig>
    );
  }
  if (mode === "dialog" || mode === "dialog-month") {
    return (
      <PlanDialog
        plan={mode === "dialog-month" ? fixtures.month : fixtures.day}
        onClose={() => {}}
        onSave={async (p) => { window.saved.push(p); }}
      />
    );
  }
  return (
    <div style={{ padding: 40 }}>
      <PlanMenu
        plan={fixtures[mode]}
        derived={false}
        busy={false}
        compact={false}
        onWrite={async (command) => { window.writes.push(command); return true; }}
        onEdit={() => {}}
      />
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
