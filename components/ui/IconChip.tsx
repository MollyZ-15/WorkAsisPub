import { icons, type LucideIcon } from "lucide-react";
import clsx from "clsx";
import { DEFAULT_ICON_TINT, resolveTint } from "./tints";

// Preserve catalog names containing acronyms that cannot round-trip through PascalCase.
const CATALOG_ICONS = Object.fromEntries(
  Object.entries(icons).map(([name, icon]) => [
    name.replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase(), icon,
  ]),
);

function toPascal(name: string): string {
  return name
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((s) => s.charAt(0).toUpperCase() + s.slice(1))
    .join("");
}

export default function IconChip({
  name,
  tint = DEFAULT_ICON_TINT,
  size = 28,
  className,
}: {
  /** lucide 图标名（kebab-case，如 "library-big"） */
  name: string;
  /** 预设色名或 "#bg:#fg" */
  tint?: string;
  size?: number;
  className?: string;
}) {
  const Icon =
    (icons as Record<string, LucideIcon>)[toPascal(name)] ?? CATALOG_ICONS[name] ?? icons.Circle;
  const { bg, fg } = resolveTint(tint);
  return (
    <span
      className={clsx(
        "inline-flex flex-none items-center justify-center rounded-[9px]",
        className,
      )}
      style={{ width: size, height: size, background: bg, color: fg }}
    >
      <Icon
        style={{ width: Math.round(size * 0.54), height: Math.round(size * 0.54) }}
        strokeWidth={2.2}
      />
    </span>
  );
}
