"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ChevronsLeft } from "lucide-react";
import clsx from "clsx";
import { navItemsFor, isNavActive } from "./nav-items";
import { modeFromPathname, modeHome } from "@/lib/mode";
import ModeSwitch from "./ModeSwitch";

const STORAGE_KEY = "nav:rail";

export default function Sidebar() {
  const pathname = usePathname();
  const mode = modeFromPathname(pathname);
  const [rail, setRail] = useState(false);

  useEffect(() => {
    try {
      // Restore the browser preference after hydration so server markup stays stable.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setRail(localStorage.getItem(STORAGE_KEY) === "1");
    } catch {
      /* localStorage 不可用时保持展开 */
    }
  }, []);

  const toggle = () => {
    setRail((v) => {
      const next = !v;
      try {
        localStorage.setItem(STORAGE_KEY, next ? "1" : "0");
      } catch {
        /* ignore */
      }
      return next;
    });
  };

  return (
    <aside
      className={clsx(
        "sticky top-0 hidden h-dvh flex-none flex-col self-start border-r border-[var(--border)] bg-[var(--card)] py-5 transition-[width] duration-200 md:flex",
        rail ? "w-[66px] px-2.5" : "w-[196px] px-3.5",
      )}
    >
      <div
        className={clsx(
          "flex items-center",
          rail ? "flex-col gap-2 pb-3.5" : "px-2.5 pb-[18px]",
        )}
      >
        <Link href={modeHome(mode)} className="text-[17px] font-extrabold">
          {rail ? (
            <span className="text-[var(--primary)]">W</span>
          ) : (
            <>
              WL<span className="text-[var(--primary)]">Asist</span>
            </>
          )}
        </Link>
        {rail ? null : <div className="flex-1" />}
        <button
          type="button"
          onClick={toggle}
          aria-label={rail ? "展开侧栏" : "收起侧栏"}
          className="flex cursor-pointer items-center justify-center rounded-[10px] p-1.5 text-[var(--muted-foreground)] hover:bg-[var(--muted)]"
        >
          <ChevronsLeft
            size={16}
            className={clsx("transition-transform", rail ? "rotate-180" : "")}
          />
        </button>
      </div>

      <nav className="flex flex-col gap-1">
        {navItemsFor(mode).map(({ href, label, icon: Icon }) => {
          const active = isNavActive(pathname, href);
          return (
            <Link
              key={href}
              href={href}
              title={rail ? label : undefined}
              className={clsx(
                "flex items-center rounded-xl text-[13.5px] font-medium",
                rail ? "justify-center py-2.5" : "gap-2.5 px-3 py-[9px]",
                active
                  ? "bg-[var(--violet-soft)] font-bold text-[var(--primary-strong)]"
                  : "text-[var(--muted-foreground)] hover:bg-[var(--muted)]",
              )}
            >
              <Icon
                size={17}
                strokeWidth={active ? 2.4 : 2}
                className="flex-none"
              />
              {rail ? null : label}
            </Link>
          );
        })}
      </nav>

      <div className="flex-1" />

      <ModeSwitch variant={rail ? "rail" : "sidebar"} />
    </aside>
  );
}
