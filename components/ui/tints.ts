/** 卡片/图标底色轮换,打卡页、仪表盘、图标选择器共用同一顺序。 */
export const TINTS = ["orange", "blue", "rose", "green", "violet", "amber"];

export const DEFAULT_ICON_TINT = "violet";

/** Category labels use muted colors independently of user-selected icon tints. */
export const CATEGORY_COLORS: Record<string, { bg: string; fg: string }> = {
  orange: { bg: "#FADEC9", fg: "#854C1D" },
  blue: { bg: "#D3E5FF", fg: "#28456C" },
  rose: { bg: "#F5E0E9", fg: "#80465F" },
  green: { bg: "#DBEBDD", fg: "#2B593F" },
  violet: { bg: "#E8DBF4", fg: "#553B69" },
  amber: { bg: "#F4E4BC", fg: "#6C5525" },
};

export function isIconTint(value: unknown): value is string {
  return typeof value === "string" && (TINTS.includes(value) || /^#[0-9a-f]{6}:#[0-9a-f]{6}$/i.test(value));
}

/** 预设配色的具体色值(彩色圆角底 + 同色系深前景),IconChip 与分类标签胶囊共用。 */
export const TINT_COLORS: Record<string, { bg: string; fg: string }> = {
  violet: { bg: "#F3E8FF", fg: "#8B5CF6" },
  rose: { bg: "#FFE4EC", fg: "#E05B8A" },
  orange: { bg: "#FFE8D6", fg: "#EA7A3C" },
  blue: { bg: "#E0ECFF", fg: "#4A7FD4" },
  amber: { bg: "#FFF3D1", fg: "#C08A1E" },
  green: { bg: "#DCF5E5", fg: "#2F9E63" },
};

/** tint 支持预设名或 "#背景:#前景"，图标与目标标签共用。 */
export function resolveTint(tint: string = DEFAULT_ICON_TINT): { bg: string; fg: string } {
  if (TINT_COLORS[tint]) return TINT_COLORS[tint];
  const [bg, fg] = tint.split(":");
  if (bg?.startsWith("#")) {
    return { bg, fg: fg?.startsWith("#") ? fg : "#6D5AE0" };
  }
  return TINT_COLORS.violet;
}
