"use client";

import { usePathname } from "next/navigation";
import Sidebar from "@/components/shell/Sidebar";
import BottomTabs from "@/components/shell/BottomTabs";
import ChatFab from "@/components/shell/ChatFab";

export default function MainShell({
  children,
  initialAiEnabled,
  desktopSdk=false,
}: {
  children: React.ReactNode;
  initialAiEnabled: boolean;
  desktopSdk?: boolean;
}) {
  const pathname = usePathname();
  const taskbook = pathname === "/taskbook" || pathname === "/work/taskbook";
  return (
    <div className="flex min-h-dvh">
      <Sidebar />
      <main className={`min-w-0 flex-1 py-6 md:px-8 md:py-7 ${taskbook ? "px-[14px] pb-[200px] md:pb-[130px]" : "px-5 pb-40 md:pb-8"}`}>
        {children}
      </main>
      <BottomTabs />
      {!desktopSdk && <ChatFab initialEnabled={initialAiEnabled} />}
    </div>
  );
}
