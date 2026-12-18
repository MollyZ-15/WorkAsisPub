import { expect, it } from "vitest";
import { buildMusingTree } from "@/components/timeline/musing-tree";

const item = (rel: string, topic: string, mtime = 0) => ({
  rel,
  topic,
  title: rel.split("/").at(-1)!.replace(/\.md$/, ""),
  excerpt: "",
  mtime,
});

it("按 Obsidian 目录结构原样嵌套,不做层级加工", () => {
  const tree = buildMusingTree([
    item("Personal/Notes/理财/2027年预算.md", "理财", 2),
    item("Personal/Notes/理财/基金/主动.md", "理财/基金", 3),
    item("Personal/Notes/旅行/京都.md", "旅行", 1),
    item("Personal/Notes/散记.md", "", 4),
  ]);
  expect(tree.files.map((f) => f.title)).toEqual(["散记"]);
  const names = tree.children.map((c) => c.name);
  expect(names.sort()).toEqual(["旅行", "理财"].sort());
  const finance = tree.children.find((c) => c.name === "理财")!;
  expect(finance.files.map((f) => f.title)).toEqual(["2027年预算"]);
  expect(finance.children.map((c) => c.name)).toEqual(["基金"]);
  expect(finance.children[0].path).toBe("理财/基金");
  expect(finance.children[0].files.map((f) => f.title)).toEqual(["主动"]);
});

it("同目录内文件按 mtime 新的在前", () => {
  const tree = buildMusingTree([
    item("Personal/Notes/理财/旧.md", "理财", 1),
    item("Personal/Notes/理财/新.md", "理财", 9),
  ]);
  expect(tree.children[0].files.map((f) => f.title)).toEqual(["新", "旧"]);
});
