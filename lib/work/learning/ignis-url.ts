/**
 * 共享的 Ignis 编辑器地址(与 /api/work/learning 同一份配置);
 * 未配置或非法时返回 null,前端据此藏起 Obsidian 入口。
 */
export function ignisUrl(): string | null {
  try {
    const url = new URL(process.env.EDITOR_URL ?? "");
    return ["https:", "http:"].includes(url.protocol) && !url.username && !url.password
      ? url.href
      : null;
  } catch {
    return null;
  }
}
