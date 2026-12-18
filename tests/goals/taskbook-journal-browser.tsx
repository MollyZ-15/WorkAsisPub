import React from "react";
import { createRoot } from "react-dom/client";
import { SWRConfig } from "swr";
import GoalJournal from "../../components/goals/GoalJournal";

createRoot(document.getElementById("root")!).render(<SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}><main style={{ maxWidth: 900, margin: "auto", padding: 12 }}><GoalJournal presentation="taskbook" goalTargets={{ "Personal/Goals/a.md": { id: "goal-a", title: "读书" } }} onGoalNavigate={id => { document.title = id; }} /><button>Outside</button></main></SWRConfig>);
