import React from "react";
import { createRoot } from "react-dom/client";
import { SWRConfig } from "swr";
import TaskbookWorkspace from "@/components/taskbook/TaskbookWorkspace";

createRoot(document.getElementById("root")!).render(
  <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0, shouldRetryOnError: false }}>
    <TaskbookWorkspace />
  </SWRConfig>,
);
