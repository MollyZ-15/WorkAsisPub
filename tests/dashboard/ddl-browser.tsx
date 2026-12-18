import React from "react";
import { createRoot } from "react-dom/client";
import { SWRConfig } from "swr";
import RecentDDLCard from "@/components/dashboard/RecentDDLCard";
import GoalsTable from "@/components/dashboard/GoalsTable";
import GoalEditButton from "@/components/dashboard/GoalEditButton";

/**
 * 手动加 DDL 的入口已经收敛到首页这张卡上（0b8176a：快速输入条的勾选框退役），
 * 所以夹具只留两条真实入口：默认的近期 DDL 卡，和复习目标编辑用的目标表。
 */
function App() {
  const mode = new URLSearchParams(location.search).get("fixture");
  const goals = [{ title: "Bravo", priority: 3 }, { title: "Alpha", priority: 1 }].map(g => ({ ...g, rel: `Personal/Goals/2026/${g.title}.md`, year: 2026, status: "active" as const, body: "Keep motivation", metric: { source: "manual" }, manualProgress: 42, quotaOverrides: { "2026-09": 4 }, progress: { value: 0.42, current: 42, target: 100 } }));
  return <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0, shouldRetryOnError: false }}>
    {mode === "goals" ? <GoalsTable rows={goals.map(g => ({ title: g.title, priority: g.priority, category: "A", progress: .42 }))}>{goals.map(goal => <div key={goal.rel} className="flex"><a href={`/taskbook?goal=${goal.rel}`}>{goal.title}</a><GoalEditButton initial={goal} categories={["A"]} /></div>)}</GoalsTable>
      : <RecentDDLCard date="2026-09-15" />}
  </SWRConfig>;
}
createRoot(document.getElementById("root")!).render(<App />);
