/**
 * 把随想列表按 Obsidian 目录结构组装成嵌套树。
 * 输入的 topic / dirs 是相对 Personal/Notes 的完整目录路径(可嵌套,如「理财/基金」);
 * dirs 含空目录,保证没有文件的目录也出现在树上。
 */

export interface MusingTreeItem {
  rel: string;
  title: string;
  excerpt: string;
  topic: string;
  mtime: number;
}

export interface MusingTreeNode {
  /** 目录名(根节点为空) */
  name: string;
  /** 相对 Personal/Notes 的完整目录路径 */
  path: string;
  children: MusingTreeNode[];
  files: MusingTreeItem[];
}

export function buildMusingTree(items: MusingTreeItem[], dirPaths: string[] = []): MusingTreeNode {
  const root: MusingTreeNode = { name: "", path: "", children: [], files: [] };
  const dirs = new Map<string, MusingTreeNode>([["", root]]);
  const dirFor = (path: string): MusingTreeNode => {
    const existing = dirs.get(path);
    if (existing) return existing;
    const parentPath = path.split("/").slice(0, -1).join("/");
    const node: MusingTreeNode = {
      name: path.split("/").at(-1)!,
      path,
      children: [],
      files: [],
    };
    dirs.set(path, node);
    dirFor(parentPath).children.push(node);
    return node;
  };
  for (const dirPath of dirPaths) if (dirPath !== "") dirFor(dirPath);
  for (const item of items) dirFor(item.topic).files.push(item);
  const sortLevel = (node: MusingTreeNode) => {
    node.children.sort((a, b) => a.name.localeCompare(b.name, "zh"));
    node.files.sort((a, b) => b.mtime - a.mtime);
    node.children.forEach(sortLevel);
  };
  sortLevel(root);
  return root;
}
