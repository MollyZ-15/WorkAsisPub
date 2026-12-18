import clsx from "clsx";
import type { ReactNode } from "react";

/** 仪表盘卡片外壳：白底圆角 + 小标题栏，样式对齐 mockup 的 .card。 */
export default function Card({
  title,
  right,
  className,
  children,
}: {
  title?: string;
  right?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section
      className={clsx(
        "rounded-[18px] border border-[var(--border)] bg-[var(--card)] px-[18px] py-4 shadow-[0_4px_20px_rgba(140,124,240,0.06)]",
        className
      )}
    >
      {title !== undefined && (
        <h3 className="mb-3 flex items-center justify-between text-xs font-semibold tracking-[0.06em] text-[var(--muted-foreground)]">
          {title}
          {right}
        </h3>
      )}
      {children}
    </section>
  );
}
