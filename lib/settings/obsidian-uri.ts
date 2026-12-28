/**
 * 由本机 Obsidian 仓库路径构造 obsidian:// 打开 URI。
 * Obsidian URI 只认仓库名(默认 = 文件夹名);空白路径返回 null。
 */
export function obsidianUri(localPath: string): string | null {
  const trimmed = localPath.trim();
  if (trimmed === "") return null;
  const name = trimmed.replace(/[\\/]+$/, "").split(/[\\/]/).pop() ?? "";
  if (name === "" || /^[A-Za-z]:$/.test(name)) return null;
  return `obsidian://open?vault=${encodeURIComponent(name)}`;
}

/**
 * 浏览器目录选择(webkitdirectory)只暴露相对路径,取首段即所选文件夹名。
 * 空列表(空文件夹/全隐藏文件)返回 null,调用方提示改手动输入。
 */
export function folderNameFromRelativePaths(relativePaths: string[]): string | null {
  const first = relativePaths[0];
  if (first === undefined) return null;
  return first.split("/")[0] || null;
}
