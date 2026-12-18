"use client";

import { usePathname, useRouter } from "next/navigation";
import clsx from "clsx";
import { modeFromPathname, modeHome, type Mode } from "@/lib/mode";

const LABEL: Record<Mode, string> = { life: "Life", work: "Work" };
const MODES: readonly Mode[] = ["life", "work"];

/**
 * 模式切换（设置中心版）。
 *
 * 只在移动端显示：桌面侧栏底部已经常驻一个 ModeSwitch，两处都摆就是同一件事的
 * 两个入口。窄屏够不到侧栏，才需要这里补上一个。
 */
export default function ModeCard() {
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

  return (
    <section className="rounded-xl border border-[var(--border)] bg-[var(--background)] p-4 md:hidden">
      <h2 className="text-[15px] font-bold">模式</h2>
      <p className="mt-1.5 text-xs leading-relaxed text-[var(--muted-foreground)]">
        Life 是个人生活，Work 是工作。两个模式的数据与 AI 上下文互不可见。
      </p>
      <div className="mt-3 flex gap-[3px] rounded-xl bg-[var(--muted)] p-[3px] text-xs font-semibold">
        {MODES.map((mode) => {
          const active = mode === current;
          return (
            <button
              key={mode}
              type="button"
              onClick={() => switchTo(mode)}
              aria-current={active ? "true" : undefined}
              className={clsx(
                "flex-1 cursor-pointer rounded-[9px] py-2 text-center",
                active
                  ? "bg-[var(--primary)] text-white"
                  : "text-[var(--muted-foreground)]",
              )}
            >
              {LABEL[mode]}
            </button>
          );
        })}
      </div>
    </section>
  );
}
