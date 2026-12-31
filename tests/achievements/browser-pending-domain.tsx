import React from "react";
import { createRoot } from "react-dom/client";
import { SWRConfig } from "swr";
import PendingQueue from "@/components/achievements/PendingQueue";

createRoot(document.getElementById("root")!).render(
  <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0, shouldRetryOnError: false }}>
    <PendingQueue domain={location.pathname.startsWith("/work") ? "work" : "life"} />
  </SWRConfig>,
);
