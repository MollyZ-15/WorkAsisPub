import { createRoot } from "react-dom/client";
import { SWRConfig } from "swr";
import TaskbookWorkspace from "@/components/taskbook/TaskbookWorkspace";
import Timeline from "@/components/timeline/Timeline";

createRoot(document.getElementById("root")!).render(
  <SWRConfig value={{ provider: () => new Map(), shouldRetryOnError: false }}>
    {location.pathname === "/timeline" ? <Timeline initialDate="2026-09-17" /> : <TaskbookWorkspace />}
  </SWRConfig>,
);
