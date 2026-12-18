"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import clsx from "clsx";
import { navItemsFor, isNavActive } from "./nav-items";
import { modeFromPathname } from "@/lib/mode";

/** 移动端底部页签（与侧栏同序） */
export default function BottomTabs() {
  const pathname = usePathname();
  return (
    <nav className="fixed inset-x-0 bottom-0 z-40 border-t border-[var(--border)] bg-[var(--card)] pb-[env(safe-area-inset-bottom)] md:hidden">
      <div className="flex overflow-x-auto">
        {navItemsFor(modeFromPathname(pathname)).map(({ href, label, icon: Icon }) => {
          const active = isNavActive(pathname, href);
          return (
            <Link
              key={href}
              href={href}
              className={clsx(
                "flex min-w-0 flex-1 flex-col items-center gap-0.5 py-3 text-[11px]",
                active
                  ? "font-bold text-[var(--primary-strong)]"
                  : "text-[var(--muted-foreground)]",
              )}
            >
              <Icon size={22} strokeWidth={active ? 2.4 : 2} />
              {label}
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
