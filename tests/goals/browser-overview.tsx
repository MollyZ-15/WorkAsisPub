import React from "react";
import { createRoot } from "react-dom/client";
import GoalsPage from "@/app/(main)/goals/page";

createRoot(document.getElementById("root")!).render(
  <div className="flex min-h-dvh">
    <aside className="hidden w-[196px] flex-none md:block" />
    <main className="min-w-0 flex-1 px-5 py-6 pb-24 md:px-8 md:py-7 md:pb-8"><GoalsPage /></main>
  </div>,
);
