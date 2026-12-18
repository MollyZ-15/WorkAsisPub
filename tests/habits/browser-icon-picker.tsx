import React from "react";
import { createRoot } from "react-dom/client";
import HabitFormDialog from "@/components/habits/HabitFormDialog";
import GoalFormDialog from "@/components/goals/GoalFormDialog";

const common = { onClose() { document.body.dataset.closed = "true"; }, async onSave() {} };
createRoot(document.getElementById("root")!).render(
  location.search.includes("goal")
    ? <GoalFormDialog {...common} categories={[]} initial={{ rel: "g", year: 2026, title: "阅读", status: "active", icon: "star", iconTint: "#eef2ff:#123456", progress: { value: 0, current: 0, target: 0 } }} />
    : <HabitFormDialog {...common} initial={{ id: "h_read0001", name: "阅读", icon: "star", iconTint: "#eef2ff:#123456" }} />,
);
