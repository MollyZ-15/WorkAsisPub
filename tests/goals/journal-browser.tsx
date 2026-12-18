import React from "react";
import { createRoot } from "react-dom/client";
import GoalJournal from "@/components/goals/GoalJournal";

createRoot(document.getElementById("root")!).render(<GoalJournal goalRel="Personal/Goals/2026/actual.md" />);
