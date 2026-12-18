import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import AchievementCard from "@/components/achievements/AchievementCard";
import AchievementDetailDialog from "@/components/achievements/AchievementDetailDialog";
import { textImage } from "@/lib/achievements/image";
import type { WallItem } from "@/lib/achievements/view";

const achievement: Extract<WallItem, { kind: "achievement" }> = {
  kind: "achievement",
  rel: "Personal/Achievements/First race.md",
  title: "First race with a long title that should remain accessible",
  date: "2026-09-12",
  type: "manual",
  image: textImage("First race"),
  note: "Finished with friends",
  body: "Private source text",
  habit: "Running",
  goal: "Marathon",
  domain: "life",
};

function render(item: WallItem) {
  return renderToStaticMarkup(
    createElement(AchievementCard, { item, tint: "#F3E8FF", onOpen() {} }),
  );
}

it.each(["streak", "count"] as const)("uses the habit name in %s card and detail while preserving the ID link", (cardKind) => {
  const item: WallItem = {
    kind: "derived", cardKind, habit: "h_12345678", habitName: "Reading",
    icon: "book", value: 10, unit: "次", date: "2026-09-12", domain: "life",
  };
  expect.soft(render(item)).toContain("习惯 · Reading ·");
  const html = renderToStaticMarkup(createElement(AchievementDetailDialog, {
    item, tint: "#F3E8FF", onClose() {},
  }));
  expect(html).toContain("「Reading」");
  expect(html).toContain("习惯 · Reading");
  expect(html).toContain('href="/habits/h_12345678?from=achievements"');
  expect(html).not.toContain("「h_12345678」");
});

it("combines association and type into one compact info row without repeating the note", () => {
  const html = render(achievement);
  expect(html).toContain('title="习惯 · Running · 目标 · Marathon · 手动记录"');
  expect(html).toContain('title="' + achievement.title + '"');
  expect(html).toContain('dateTime="2026-09-12"');
  expect(html).toContain(">09-12</time>");
  expect(html).toContain("gap-[3px]");
  expect(html).toContain("leading-[1.35]");
  expect(html).toContain("flex-col gap-2");
  expect(html).toContain("truncate");
  expect(html).not.toContain("Private source text");
  expect(html).toContain('type="button"');
  expect(html).toContain("<img");
});

it.each([
  ["manual", "手动记录"],
  ["goal", "目标达成"],
  ["ai", "AI 提取"],
] as const)(
  "appends the %s source text after the association in one row",
  (type, typeText) => {
    const html = render({ ...achievement, type, note: "  " });
    expect(html).toContain(
      `title="习惯 · Running · 目标 · Marathon · ${typeText}"`,
    );
    expect(html.match(/<p\b/g)).toHaveLength(2);
    expect(html).not.toContain("flex-wrap");
  },
);

it("shows only the type when nothing is linked", () => {
  const html = render({
    ...achievement,
    note: "",
    habit: " ",
    goal: undefined,
  });
  const rows = html.match(/<p\b[^>]*>.*?<\/p>/g) ?? [];
  expect(rows).toHaveLength(2);
  expect(rows[1]).toContain("手动记录");
  expect(rows[1]).not.toContain("习惯");
  expect(html).not.toContain("Private source text");
});

it.each(["Finished with friends", "", "  "])(
  "keeps the compact two-row grid independently of note content (%j)",
  (note) => {
    const card = AchievementCard({
      item: { ...achievement, note, habit: undefined, goal: undefined },
      tint: "#F3E8FF",
      onOpen() {},
    });
    const info = card.props.children[1];
    expect(info.props.className.split(" ")).toEqual(
      expect.arrayContaining(["grid", "grid-rows-[auto_15px]", "gap-[3px]"]),
    );
  },
);

it("preserves the photo cover and the detail action", () => {
  const onOpen = vi.fn();
  const item: WallItem = {
    ...achievement,
    image: {
      mode: "photo",
      path: "Attachments/race.jpg",
      name: "race.jpg",
      crop: { x: 0.5, y: 0.5, zoom: 1 },
    },
  };
  const card = AchievementCard({ item, tint: "#F3E8FF", onOpen });
  card.props.onClick();
  expect(onOpen).toHaveBeenCalledOnce();
  const html = renderToStaticMarkup(card);
  expect(html).toContain('alt="成就照片"');
  expect(html).toContain("race.jpg");
  expect(html).toContain("aspect-[3/2]");
});

it.each([
  {
    cardKind: "streak",
    unit: "天",
    value: 30,
    title: "连续打卡",
    badge: "连续",
    period: "截至 2026-09-12",
  },
  {
    cardKind: "streak",
    unit: "周",
    value: 4,
    title: "连续打卡",
    badge: "连续",
    period: "截至 2026-09-12",
  },
  {
    cardKind: "streak",
    unit: "月",
    value: 3,
    title: "连续打卡",
    badge: "连续",
    period: "截至 2026-09-12",
  },
  {
    cardKind: "count",
    unit: "次",
    value: 120,
    title: "本年累计",
    badge: "累计",
    period: "2026 年",
  },
] as const)(
  "shows $cardKind statistics only in the text image, with two text rows below",
  ({ cardKind, unit, value, title, badge, period }) => {
    const html = render({
      kind: "derived",
      cardKind,
      habit: "Reading",
      icon: "book",
      value,
      unit,
      domain: "life",
      date: "2026-09-12",
    });
    const rows = html.match(/<p\b[^>]*>.*?<\/p>/g) ?? [];
    // 数值只在文字图里,下方文字固定两行:标题行 + 关联行。
    expect(rows).toHaveLength(2);
    expect(rows[0]).toContain(`>${title}</p>`);
    expect(html).toContain(`>${badge}</span>`);
    expect(html).not.toContain("<strong");
    expect(rows[1]).toContain(`习惯 · Reading · ${period}`);
    expect(rows[1]).not.toContain(`${value} ${unit}`);
  },
);
