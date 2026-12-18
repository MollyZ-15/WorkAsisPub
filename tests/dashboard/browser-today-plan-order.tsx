import React from "react";
import { createRoot } from "react-dom/client";
import { SWRConfig } from "swr";
import TodayPlansCard from "@/components/dashboard/TodayPlansCard";

createRoot(document.getElementById("root")!).render(
  <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0, shouldRetryOnError: false }}>
    <TodayPlansCard date="2026-09-15" />
  </SWRConfig>,
);
