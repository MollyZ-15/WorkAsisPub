import React from "react";
import { createRoot } from "react-dom/client";
import { JournalTrend } from "@/components/goals/GoalJournal";

createRoot(document.getElementById("root")!).render(<main style={{ maxWidth: 600, margin: "auto", padding: 16 }}>
  <JournalTrend series={{ name: "weight", unit: "kg", points: [
    { date: "2026-09-01", value: 68.2, source: "a", start: 0, text: "Morning measurement" },
    { date: "2026-09-01", value: 68.2, source: "a", start: 10 },
    { date: "2026-09-01", value: 69, source: "a", start: 20 },
    { date: "2026-09-03", value: 67, source: "b", start: 0 },
  ] }} />
  <button type="button">Outside</button>
  <JournalTrend series={{ name: "flat", unit: "", points: [
    { date: "2026-09-02", value: 0, source: "c", start: 0 },
    { date: "2026-09-02", value: 0, source: "c", start: 10 },
  ] }} />
  <JournalTrend series={{ name: "single", unit: "kg", points: [{ date: "2026-09-04", value: 5, source: "single", start: 0, text: "Only observation" }] }} />
  <JournalTrend defaultKind="bar" series={{ name: "支出", unit: "元", points: [
    { date: "2026-08-01", value: 120, source: "a", start: 0 },
    { date: "2026-08-02", value: 88, source: "a", start: 1 },
    { date: "2026-08-03", value: 210, source: "a", start: 2 },
    { date: "2026-08-04", value: 160, source: "a", start: 3 },
  ] }} />
</main>);
