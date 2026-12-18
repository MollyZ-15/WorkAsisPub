import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import dayjs from "dayjs";
import { VaultStore } from "@/lib/vault/store";
import { rebuildIndex } from "@/lib/stats/habits";
import { deleteHabitDef, upsertHabitDef, type HabitDefinition } from "@/lib/habits/definitions";
import { applyFact } from "@/lib/vault/intake";
import {
  derivedCards,
  isRepresentativeValue,
  STREAK_MIN,
  COUNT_MIN,
} from "@/lib/achievements/derived";
import { wallView, wallViewDetailed } from "@/lib/achievements/view";
import { itemImage } from "@/lib/achievements/image";
import {
  createAchievement,
  nextAchievementColor,
} from "@/lib/achievements/achievements";

let dir: string;
let dbPath: string;
let store: VaultStore;

/** 固定"今天",所有打卡 fixture 相对它生成。 */
const TODAY = "2026-09-08";

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "vault-derived-"));
  dbPath = path.join(dir, "index.db");
  store = new VaultStore(dir);
  await mkdir(path.join(dir, "Daily"), { recursive: true });
  await mkdir(path.join(dir, "Personal"), { recursive: true });
});

afterEach(() => rm(dir, { recursive: true, force: true }));

/** 建一个习惯定义(自动发放 ID),返回含 id 的定义。 */
async function addDef(
  def: Omit<HabitDefinition, "id">,
): Promise<{ id: string; name: string }> {
  return upsertHabitDef(store, def);
}

/** 给某习惯打一串卡:dates 为相对 TODAY 的偏移天数(0=今天)。 */
async function checkDays(habitId: string, offsets: number[]): Promise<void> {
  for (const off of offsets) {
    const date = dayjs(TODAY).subtract(off, "day").format("YYYY-MM-DD");
    await applyFact(store, dbPath, {
      kind: "habit",
      id: habitId,
      date,
      done: true,
    });
  }
}

async function rebuild(): Promise<void> {
  await rebuildIndex(store, dbPath);
}

describe("派生统计卡", () => {
  it("excludes deleted habits from live achievement selection", async () => {
    const habit = await addDef({ name: "Reading" });
    await checkDays(habit.id, Array.from({ length: 10 }, (_, i) => i));
    expect((await derivedCards(store, dbPath, TODAY)).length).toBeGreaterThan(0);
    await deleteHabitDef(store, habit.id);
    expect(await derivedCards(store, dbPath, TODAY)).toEqual([]);
  });
  it("wall reads show persisted counts and do not consume saved colors", async () => {
    const reading = await addDef({ name: "Reading", freq: "daily" });
    await checkDays(
      reading.id,
      Array.from({ length: 10 }, (_, i) => i),
    );
    await rebuild();
    const wall = await wallView(store, dbPath, TODAY);
    expect(wall.filter(item => item.kind === "derived").map(itemImage)).toMatchObject([{ color: "purple" }, { color: "pink" }]);
    expect(await wallView(store, dbPath, TODAY)).toEqual(wall);
    const counts = await wallView(store, dbPath, TODAY, { type: "count" });
    expect(counts.filter(item => item.kind === "derived").map(itemImage)).toMatchObject([{ color: "pink" }]);
    expect(counts.filter(item => item.kind === "achievement")).toHaveLength(2);
    expect(await nextAchievementColor(store)).toBe("blue");
    expect(await store.listDir("Personal/Achievements")).toHaveLength(2);
  });

  it(`连续 ${STREAK_MIN} 天且为历史纪录 → 连续卡上墙`, async () => {
    const sport = await addDef({ name: "运动", icon: "dumbbell", freq: "daily" });
    await checkDays(sport.id, [0, 1, 2]);
    await rebuild();

    const cards = await derivedCards(store, dbPath, TODAY);
    const streak = cards.find((c) => c.kind === "streak");
    expect(streak).toMatchObject({
      habit: sport.id,
      habitName: "运动",
      value: STREAK_MIN,
      unit: "天",
      date: TODAY,
    });
  });

  it("连续不足门槛不上墙;中断(昨天也没打)自动下墙", async () => {
    const sport = await addDef({ name: "运动", freq: "daily" });
    // 只连续 2 天:不足门槛
    await checkDays(sport.id, [0, 1]);
    await rebuild();
    expect(
      (await derivedCards(store, dbPath, TODAY)).filter(
        (c) => c.kind === "streak",
      ),
    ).toHaveLength(0);

    // 5 天连续,但最后一次打卡在前天(昨天已断):下墙
    const reading = await addDef({ name: "阅读", freq: "daily" });
    await checkDays(reading.id, [2, 3, 4, 5, 6]);
    await rebuild();
    const cards = await derivedCards(store, dbPath, TODAY);
    expect(
      cards.find((c) => c.kind === "streak" && c.habit === reading.id),
    ).toBeUndefined();
    // 今天还在打的习惯不受影响
    expect(
      cards.find((c) => c.kind === "streak" && c.habit === sport.id),
    ).toBeUndefined();
  });

  it("未追平历史纪录不上墙;追平后自动回来", async () => {
    const reading = await addDef({ name: "阅读", freq: "daily" });
    // 历史纪录:30-40 天前连续 5 天
    await checkDays(reading.id, [30, 31, 32, 33, 34]);
    // 当前连续 4 天(< 纪录 5)
    await checkDays(reading.id, [0, 1, 2, 3]);
    await rebuild();
    expect(
      (await derivedCards(store, dbPath, TODAY)).find(
        (c) => c.kind === "streak" && c.habit === reading.id,
      ),
    ).toBeUndefined();

    // 再补一天:连续 5 天追平纪录 → 回来
    await checkDays(reading.id, [4]);
    await rebuild();
    const card = (await derivedCards(store, dbPath, TODAY)).find(
      (c) => c.kind === "streak" && c.habit === reading.id,
    );
    expect(card?.value).toBe(5);
  });

  it(`本年累计 ≥ ${COUNT_MIN} 次 → 累计卡上墙,显示实时次数`, async () => {
    const words = await addDef({ name: "背单词", freq: "daily" });
    const offsets = Array.from({ length: COUNT_MIN }, (_, i) => i + 10);
    await checkDays(words.id, offsets);
    await rebuild();

    let cards = await derivedCards(store, dbPath, TODAY);
    expect(
      cards.find((c) => c.kind === "count" && c.habit === words.id),
    ).toMatchObject({ habitName: "背单词", value: COUNT_MIN, unit: "次" });

    // 多打一次,计数实时 +1
    await checkDays(words.id, [0]);
    await rebuild();
    cards = await derivedCards(store, dbPath, TODAY);
    expect(
      cards.find((c) => c.kind === "count" && c.habit === words.id)?.value,
    ).toBe(COUNT_MIN + 1);
  });

  it("每周型习惯的连续卡按「周」计", async () => {
    const drawing = await addDef({
      name: "画画",
      freq: { type: "weekly", count: 2 },
    });
    // 最近 3 周每周各 2 次(含本周)
    await checkDays(drawing.id, [0, 1, 7, 8, 14, 15]);
    await rebuild();

    const card = (await derivedCards(store, dbPath, TODAY)).find(
      (c) => c.kind === "streak" && c.habit === drawing.id,
    );
    expect(card).toMatchObject({ value: 3, unit: "周" });
  });

  it("归档习惯不再派生统计卡", async () => {
    const sport = await addDef({ name: "运动", freq: "daily", archived: true });
    const reading = await addDef({ name: "阅读", freq: "daily" });
    await checkDays(sport.id, [0, 1, 2]);
    await checkDays(reading.id, [0, 1, 2]);
    await rebuild();

    const habits = (await derivedCards(store, dbPath, TODAY)).map(
      (c) => c.habit,
    );
    expect(habits).toContain(reading.id);
    expect(habits).not.toContain(sport.id);
  });
});

describe("首页节点判定", () => {
  it("10 的倍数、整月或整年才算节点", () => {
    expect(isRepresentativeValue(10, "天")).toBe(true);
    expect(isRepresentativeValue(20, "天")).toBe(true);
    expect(isRepresentativeValue(5, "天")).toBe(false);
    expect(isRepresentativeValue(15, "天")).toBe(false);
    expect(isRepresentativeValue(17, "天")).toBe(false);
    expect(isRepresentativeValue(30, "天")).toBe(true);
    expect(isRepresentativeValue(365, "天")).toBe(true);

    expect(isRepresentativeValue(4, "周")).toBe(true);
    expect(isRepresentativeValue(5, "周")).toBe(false);
    expect(isRepresentativeValue(6, "周")).toBe(false);
    expect(isRepresentativeValue(52, "周")).toBe(true);

    expect(isRepresentativeValue(5, "月")).toBe(false);
    expect(isRepresentativeValue(6, "月")).toBe(false);
    expect(isRepresentativeValue(12, "月")).toBe(true);

    expect(isRepresentativeValue(10, "次")).toBe(true);
    expect(isRepresentativeValue(11, "次")).toBe(false);
    expect(isRepresentativeValue(15, "次")).toBe(false);
    expect(isRepresentativeValue(20, "次")).toBe(true);
    expect(isRepresentativeValue(30, "次")).toBe(true);
    expect(isRepresentativeValue(365, "次")).toBe(true);
  });

  it("0 与非整数不算节点", () => {
    expect(isRepresentativeValue(0, "天")).toBe(false);
    expect(isRepresentativeValue(-5, "天")).toBe(false);
    expect(isRepresentativeValue(5.5, "天")).toBe(false);
  });
});

describe("scope=home", () => {
  it("连续 9 天不上首页，到 10 天才上", async () => {
    const sport = await addDef({ name: "运动", freq: "daily" });
    await checkDays(sport.id, [0, 1, 2, 3, 4, 5, 6, 7, 8]);
    await rebuild();

    expect(
      (await wallView(store, dbPath, TODAY)).filter(
        (item) => item.kind === "derived" && item.cardKind === "streak",
      ),
    ).toHaveLength(1);
    expect(
      (
        await wallView(store, dbPath, TODAY, { scope: "home" })
      ).filter((item) => item.kind === "derived"),
    ).toEqual([]);

    await checkDays(sport.id, [9]);
    await rebuild();
    expect(
      (
        await wallView(store, dbPath, TODAY, { scope: "home" })
      ).filter(
        (item) => item.kind === "derived" && item.cardKind === "streak",
      ),
    ).toMatchObject([{ value: 10 }]);
  });

  it("累计卡只在 10/20/30… 节点出现", async () => {
    const words = await addDef({ name: "背单词", freq: "daily" });
    // 每两天一次，避免形成连续卡
    await checkDays(words.id, [20, 22, 24, 26, 28, 30, 32, 34, 36, 38]);
    await rebuild();

    expect(
      (
        await wallView(store, dbPath, TODAY, { scope: "home" })
      ).filter(
        (item) => item.kind === "derived" && item.cardKind === "count",
      ),
    ).toMatchObject([{ value: 10 }]);

    await checkDays(words.id, [40]);
    await rebuild();
    expect(
      (
        await wallView(store, dbPath, TODAY, { scope: "home" })
      ).filter(
        (item) => item.kind === "derived" && item.cardKind === "count",
      ),
    ).toEqual([]);
  });

  it("scope=home 不影响落盘成就，也不计入 hiddenByDomain", async () => {
    const sport = await addDef({ name: "运动", freq: "daily" });
    await checkDays(sport.id, [0, 1, 2, 3]);
    await rebuild();
    await createAchievement(store, { title: "手动成就", date: TODAY });

    const home = await wallViewDetailed(store, dbPath, TODAY, {
      scope: "home",
      domain: "life",
    });
    expect(
      home.items
        .filter((item) => item.kind === "achievement")
        .map((item) => item.title),
    ).toEqual(["手动成就"]);
    expect(home.hiddenByDomain).toBe(0);
  });
});
