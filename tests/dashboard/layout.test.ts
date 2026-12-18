import React from "react";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import Dashboard from "@/components/dashboard/Dashboard";
import AchievementsCard from "@/components/dashboard/AchievementsCard";
import NoteCard from "@/components/dashboard/NoteCard";
import RecentDDLCard from "@/components/dashboard/RecentDDLCard";
import ReviewCard from "@/components/dashboard/ReviewCard";
import TodayPlansCard from "@/components/dashboard/TodayPlansCard";

vi.mock("server-only", () => ({}));

type Node = React.ReactElement<{ className?: string; children?: React.ReactNode }>;

function find(node: React.ReactNode, match: (el: Node) => boolean): Node | undefined {
  for (const child of React.Children.toArray(node)) {
    if (!React.isValidElement(child)) continue;
    const el = child as Node;
    if (match(el)) return el;
    const hit = find(el.props.children, match);
    if (hit) return hit;
  }
  return undefined;
}

/** 文档顺序摊平,用于比较两块谁在前。 */
function flatten(node: React.ReactNode, into: React.ReactNode[] = []) {
  for (const child of React.Children.toArray(node)) {
    if (!React.isValidElement(child)) continue;
    into.push(child);
    flatten((child as Node).props.children, into);
  }
  return into;
}

const components = (node: React.ReactNode) =>
  React.Children.toArray(node).map((child) => (React.isValidElement(child) ? child.type : null));

const rows = (node: React.ReactNode) => find(node, (el) => String(el.props.className ?? "").includes("lg:grid-cols-3"));

/** 真实渲染某个域的仪表盘;临时目录兜底,不碰本机数据。 */
async function dashboard(domain: "work" | "life") {
  const root = await mkdtemp(join(tmpdir(), `dashboard-layout-${domain}-`));
  vi.stubEnv("VAULT_PATH", root);
  vi.stubEnv("DATABASE_PATH", join(root, "index.db"));
  vi.stubEnv("APP_DB_PATH", join(root, "app.db"));
  try {
    return await Dashboard({ domain });
  } finally {
    vi.unstubAllEnvs();
    await rm(root, { recursive: true, force: true });
  }
}

it("puts 今日计划 / 近期 DDL / 本周复盘 in one row, with the achievement wall on its own row below", async () => {
  const page = await dashboard("work");
  const row = rows(page);
  expect(components(row!.props.children)).toEqual([TodayPlansCard, RecentDDLCard, ReviewCard]);
  // 成就墙不在那三张卡里,也不在那之前(R.Children.toArray 会复制元素,只能按类型比对)
  const order = flatten(page);
  const at = (type: unknown) => order.findIndex((el) => React.isValidElement(el) && el.type === type);
  expect(components(row!.props.children)).not.toContain(AchievementsCard);
  expect(at(ReviewCard)).toBeLessThan(at(AchievementsCard));
});

it("keeps the life row as notes / review / DDL", async () => {
  const page = await dashboard("life");
  expect(components(rows(page)!.props.children)).toEqual([NoteCard, ReviewCard, RecentDDLCard]);
});
