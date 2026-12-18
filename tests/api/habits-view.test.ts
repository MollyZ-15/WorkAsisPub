import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import dayjs from "dayjs";
import { GET, POST } from "@/app/api/habits/route";
import { deleteHabitDef } from "@/lib/habits/definitions";
import { VaultStore } from "@/lib/vault/store";

type HabitItem = {
  name: string;
  freq: unknown;
  doneToday: boolean;
  week: boolean[];
  weekTarget?: number;
};

// 实体 ID 契约:POST /api/habits 的 name 字段携带习惯 ID
const SPORT = "h_sport001";
const READ = "h_read0001";

let vaultDir: string;
let dataDir: string;

const today = dayjs().format("YYYY-MM-DD");
// 本周一(与 weekRhythm 同口径:周一起算)
const monday = dayjs()
  .subtract((dayjs().day() + 6) % 7, "day")
  .format("YYYY-MM-DD");

beforeEach(async () => {
  vaultDir = await mkdtemp(path.join(tmpdir(), "view-api-vault-"));
  dataDir = await mkdtemp(path.join(tmpdir(), "view-api-data-"));
  process.env.VAULT_PATH = vaultDir;
  process.env.DATABASE_PATH = path.join(dataDir, "index.db");
  await mkdir(path.join(vaultDir, "Personal"), { recursive: true });
  await writeFile(
    path.join(vaultDir, "Personal/habits.json"),
    JSON.stringify({
      habits: [
        { id: SPORT, name: "运动", icon: "dumbbell", freq: "daily" },
        { id: READ, name: "阅读", icon: "book-open", freq: 3 },
      ],
    })
  );
});

afterEach(async () => {
  delete process.env.VAULT_PATH;
  delete process.env.DATABASE_PATH;
  await rm(vaultDir, { recursive: true, force: true });
  await rm(dataDir, { recursive: true, force: true });
});

async function getHabits(): Promise<HabitItem[]> {
  const res = await GET(new Request(`http://test/api/habits?date=${today}`));
  expect(res.status).toBe(200);
  return ((await res.json()) as { habits: HabitItem[] }).habits;
}

function postCheck(payload: unknown) {
  return POST(
    new Request("http://test/api/habits", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    })
  );
}

describe("习惯视图:每周圆点与本周进度", () => {
  it("excludes retained deleted habits from active choices", async () => {
    await postCheck({ name: SPORT, date: today });
    await deleteHabitDef(new VaultStore(vaultDir), SPORT);
    expect((await getHabits()).map(h => h.name)).toEqual(["阅读"]);
  });
  it("week 返回周一到周日 7 个布尔,打卡日为 true", async () => {
    await postCheck({ name: SPORT, date: monday });
    await postCheck({ name: SPORT, date: today });

    const habits = await getHabits();
    const sport = habits.find((h) => h.name === "运动");
    expect(sport?.week).toHaveLength(7);
    expect(sport?.week[0]).toBe(true); // 周一
    expect(sport?.week[(dayjs().day() + 6) % 7]).toBe(true); // 今天
    // 周一与今天之间若隔了日子,那些天为 false
    const tue = dayjs(monday).add(1, "day").format("YYYY-MM-DD");
    if (tue !== today) expect(sport?.week[1]).toBe(false);
  });

  it("频次型(每周N次)带 weekTarget;每天型不带", async () => {
    const habits = await getHabits();
    expect(habits.find((h) => h.name === "阅读")?.weekTarget).toBe(3);
    expect(habits.find((h) => h.name === "运动")?.weekTarget).toBeUndefined();
  });
});
