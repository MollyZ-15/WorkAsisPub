import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { SWRConfig } from "swr";
import TodayPlansCard from "@/components/dashboard/TodayPlansCard";
import TaskbookWorkspace from "@/components/taskbook/TaskbookWorkspace";
import GoalFormDialog from "@/components/goals/GoalFormDialog";

function App() {
  const [open, setOpen] = useState(true);
  const mode = new URLSearchParams(location.search).get("fixture");
  return <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0, shouldRetryOnError: false }}>
    {mode === "goal" ? open && <GoalFormDialog initial={{ rel: "Personal/Goals/2026/Read.md", title: "Read", year: 2026, status: "active", progress: { value: 0, current: 0, target: 0 } }} categories={[]} onClose={() => setOpen(false)} onSave={async () => {}} />
      : mode === "workspace" ? <TaskbookWorkspace /> : <TodayPlansCard date="2026-09-15" />}
  </SWRConfig>;
}
createRoot(document.getElementById("root")!).render(new URLSearchParams(location.search).has("strict") ? <React.StrictMode><App /></React.StrictMode> : <App />);
