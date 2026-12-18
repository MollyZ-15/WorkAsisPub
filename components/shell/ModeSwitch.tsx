"use client";

import { usePathname, useRouter } from "next/navigation";
import clsx from "clsx";
import { ArrowLeftRight } from "lucide-react";
import { modeFromPathname, modeHome, type Mode } from "@/lib/mode";

const LABEL: Record<Mode, string> = { life: "Life", work: "Work" };
const MODES: readonly Mode[] = ["life", "work"];

/**
 * Life/Work 模式切换。
 *
 * 当前模式从地址推导（见 lib/mode.ts），这里不持有模式状态；点击做两件事：
 * 把选择落盘（供 /launch 下次打开应用时使用），然后导航到该模式的主页。
 */
export default function ModeSwitch({ variant = "sidebar" }: { variant?: "sidebar" | "rail" | "shortcut" }) {
  const pathname = usePathname();
  const router = useRouter();
  const current = modeFromPathname(pathname);

  const switchTo = (mode: Mode) => {
    if (mode === current) return;
    // 落盘失败也照样切：模式由地址决定，不受这次写入影响。
    void fetch("/api/settings/mode", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode }),
    }).catch(() => {});
    router.push(modeHome(mode));
  };

  if (variant === "shortcut") {
    const next = current === "life" ? "work" : "life";
    return (
      <button type="button" aria-label={`切换到 ${LABEL[next]}`} onClick={() => switchTo(next)}
        className="mt-1 inline-flex min-h-7 items-center gap-1 rounded-md text-xs text-[var(--muted-foreground)] hover:text-[var(--primary-strong)] focus-visible:outline-2 focus-visible:outline-[var(--primary)] md:hidden">
        <ArrowLeftRight size={12} aria-hidden="true" />
        {LABEL[next]}
      </button>
    );
  }

  return (
    <div role="group" aria-label="切换模式" className={clsx("flex rounded-xl bg-[var(--muted)] p-[3px] text-xs font-semibold", variant === "rail" && "flex-col")}>
      {MODES.map((mode) => {
        const active = mode === current;
        return (
          <button
            key={mode}
            type="button"
            onClick={() => switchTo(mode)}
            aria-current={active ? "true" : undefined}
            className={clsx(
              "flex-1 rounded-[9px] py-1.5 text-center",
              active
                ? "bg-[var(--primary)] text-white"
                : "cursor-pointer text-[var(--muted-foreground)]",
            )}
          >
            {LABEL[mode]}
          </button>
        );
      })}
    </div>
  );
}
