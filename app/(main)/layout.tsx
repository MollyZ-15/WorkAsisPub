import MainShell from "@/components/shell/MainShell";
import { appDbPath } from "@/lib/env";
import { getAiEnabled } from "@/lib/settings/ai";

// The initial switch must reflect runtime settings, never build-time data.
export const dynamic = "force-dynamic";

export default function MainLayout({ children }: { children: React.ReactNode }) {
  return <MainShell desktopSdk={process.env.AGENT_BACKEND === "desktop-sdk"} initialAiEnabled={getAiEnabled(appDbPath())}>{children}</MainShell>;
}
