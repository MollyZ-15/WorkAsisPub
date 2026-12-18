import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import dayjs from "dayjs";
import { dailyRel } from "@/lib/vault/daily";
import { GET, POST } from "@/app/api/habits/route";
import { DELETE } from "@/app/api/habits/[name]/route";
import { VaultStore } from "@/lib/vault/store";
import { parseFrontmatter, serializeFrontmatter } from "@/lib/vault/frontmatter";
import { applyXunjiDay } from "@/lib/xunji/store";
import { rebuildIndex } from "@/lib/stats/habits";
import { appDbPath, dbPath } from "@/lib/env";

/** 种子一次 xunji 来源打卡(走与定时同步相同的幂等写入路径)。 */
function xunjiCheckin(store: VaultStore, date: string) {
  return applyXunjiDay({
    store, index: dbPath(), appDb: appDbPath(), date, habit: SPORT,
    segment: "训练 30 分钟",
  });
}

type HabitItem = {
  name: string;
  icon: string;
  freq: unknown;
  doneToday: boolean;
  streak: number;
  monthRate: number;
};

// 实体 ID 契约:HTTP 的 name 字段/路径段与日记 frontmatter 键一律携带习惯 ID
const SPORT = "h_sport001";
const READ = "h_read0001";

let vaultDir: string;
let dataDir: string;

const today = dayjs().format("YYYY-MM-DD");
const yesterday = dayjs().subtract(1, "day").format("YYYY-MM-DD");

beforeEach(async () => {
  vaultDir = await mkdtemp(path.join(tmpdir(), "habits-api-vault-"));
  dataDir = await mkdtemp(path.join(tmpdir(), "habits-api-data-"));
  process.env.VAULT_PATH = vaultDir;
  process.env.DATABASE_PATH = path.join(dataDir, "index.db");
  await mkdir(path.join(vaultDir, "Personal"), { recursive: true });
  await writeFile(
    path.join(vaultDir, "Personal/habits.json"),
    JSON.stringify({
      habits: [
        { id: SPORT, name: "运动", icon: "dumbbell", freq: "daily" },
        { id: READ, name: "阅读", icon: "book-open", freq: 3, goal: "每周 3 次" },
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

async function getHabits(date: string): Promise<HabitItem[]> {
  const res = await GET(new Request(`http://test/api/habits?date=${date}`));
  expect(res.status).toBe(200);
  const body = (await res.json()) as { habits: HabitItem[] };
  return body.habits;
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

function deleteCheck(name: string, date: string) {
  return DELETE(
    new Request(
      `http://test/api/habits/${encodeURIComponent(name)}?date=${date}`,
      { method: "DELETE" }
    ),
    { params: Promise.resolve({ name }) }
  );
}

describe("打卡 API", () => {
  it("replays an accepted DELETE through POST after a source completes", async () => {
    const store = new VaultStore(vaultDir);
    await postCheck({ name: SPORT, date: today });
    const del = () => DELETE(new Request(`http://test/api/habits/${SPORT}?date=${today}&operationId=old&expectedValue=true`, { method: "DELETE" }), { params: Promise.resolve({ name: SPORT }) });
    expect((await del()).status).toBe(200);
    await xunjiCheckin(store, today);
    const before = await store.readFile(dailyRel(today));
    const replay = await postCheck({ name: SPORT, date: today, done: false, operationId: "old", expectedValue: true });
    expect(replay.status).toBe(200);
    expect((await replay.json()).replayed).toBe(true);
    expect(await store.readFile(dailyRel(today))).toBe(before);
  });
  it("new xunji completion is labeled, allows notes, and rejects manual cancellation", async () => {
    const store = new VaultStore(vaultDir);
    await xunjiCheckin(store, today);
    expect((await postCheck({ name: SPORT, date: today, expectedValue: true })).status).toBe(200);
    const before = await store.readFile(dailyRel(today));
    expect((await deleteCheck(SPORT, today)).status).toBe(409);
    expect(await store.readFile(dailyRel(today))).toBe(before);
    expect((await getHabits(today)).find(h => h.name === "运动")).toMatchObject({ doneToday: true, completionSources: ["xunji"] });
    expect((await postCheck({ name: SPORT, date: today, note: "editable", expectedValue: true })).status).toBe(200);
    const { data } = parseFrontmatter(await store.readFile(dailyRel(today)));
    expect(data.habit_sources).toEqual({ [SPORT]: { manual: true, xunji: true } });
    expect(data.habit_notes).toEqual({ [SPORT]: "editable" });
  });

  it.each(["POST", "DELETE"])("%s rejects sourced uncheck across endpoints without mutation", async method => {
    const store = new VaultStore(vaultDir);
    await store.updateText(dailyRel(today), () => serializeFrontmatter({
      habits: { [SPORT]: true }, habit_sources: { [SPORT]: { manual: true, bbdc: true } }, habit_notes: { [SPORT]: "keep" },
    }, "body\n"));
    // 视图改由 SQLite 索引供数:直接落盘的种子日记需先重建索引
    await rebuildIndex(store, dbPath());
    const post = () => postCheck({ name: SPORT, date: today, done: false, operationId: "uncheck", expectedValue: true });
    const del = () => DELETE(new Request(`http://test/api/habits/${SPORT}?date=${today}&operationId=uncheck&expectedValue=true`, { method: "DELETE" }), { params: Promise.resolve({ name: SPORT }) });
    const before = await store.readFile(dailyRel(today));
    const first = await (method === "POST" ? post() : del());
    expect(first.status).toBe(409);
    expect((await first.json()).error).toContain("不可手动取消");
    const replay = await (method === "POST" ? del() : post());
    expect(replay.status).toBe(409);
    expect(await store.readFile(dailyRel(today))).toBe(before);
    const { data, body } = parseFrontmatter(before);
    expect(data.habit_sources).toEqual({ [SPORT]: { manual: true, bbdc: true } });
    expect(data.habit_notes).toEqual({ [SPORT]: "keep" });
    expect(body).toBe("body\n");
    expect((await getHabits(today)).find(h => h.name === "运动")?.doneToday).toBe(true);
  });

  it.each(["POST", "DELETE"])("%s rejects malformed source values with 422 without writing", async method => {
    const store = new VaultStore(vaultDir);
    const raw = `---\nhabits: {${SPORT}: true}\nhabit_sources: {${SPORT}: {manual: broken}}\n---\nkeep\n`;
    await store.updateText(dailyRel(today), () => raw);
    const res = await (method === "POST" ? postCheck({ name: SPORT, date: today }) : deleteCheck(SPORT, today));
    expect(res.status).toBe(422);
    expect(await store.readFile(dailyRel(today))).toBe(raw);
  });

  it("POST 打卡后 GET 返回 doneToday=true，并带定义元数据与统计", async () => {
    const res = await postCheck({ name: SPORT, date: today, note: "练背" });
    expect(res.status).toBe(200);

    const habits = await getHabits(today);
    const sport = habits.find((h) => h.name === "运动");
    expect(sport?.doneToday).toBe(true);
    expect(sport?.icon).toBe("dumbbell");
    expect(sport?.freq).toBe("daily");
    expect(sport?.streak).toBe(1);
    expect(sport?.monthRate).toBeGreaterThan(0);

    const reading = habits.find((h) => h.name === "阅读");
    expect(reading?.doneToday).toBe(false);
    expect(reading?.freq).toBe(3);
    // 残留 goal 键(见 fixture)被容忍但不回显——关联已收敛到目标侧 sources(T6)

    // 打卡与备注落进 vault 当日笔记(frontmatter 键为习惯 ID)
    const raw = await readFile(
      path.join(vaultDir, dailyRel(today)),
      "utf8"
    );
    expect(raw).toContain(`${SPORT}: true`);
    expect(raw).toContain("练背");
  });

  it("先打卡再保存记录不重复计数，跳过记录不清除已有备注", async () => {
    expect((await postCheck({ name: SPORT, date: today })).status).toBe(200);
    const before = (await getHabits(today)).find((h) => h.name === "运动");
    expect((await postCheck({ name: SPORT, date: today, note: "跑步三公里，状态不错" })).status).toBe(200);
    expect((await postCheck({ name: SPORT, date: today })).status).toBe(200);
    const habits = await getHabits(today);
    const sport = habits.find((h) => h.name === "运动");
    expect(sport?.doneToday).toBe(true);
    expect(sport?.streak).toBe(before?.streak);
    expect(sport?.monthRate).toBe(before?.monthRate);
    expect(habits.find((h) => h.name === "阅读")?.doneToday).toBe(false);
    const raw = await readFile(path.join(vaultDir, dailyRel(today)), "utf8");
    expect(raw).toContain("跑步三公里，状态不错");
  });

  it("DELETE 取消打卡后 GET 返回 doneToday=false", async () => {
    await postCheck({ name: SPORT, date: today });
    const res = await deleteCheck(SPORT, today);
    expect(res.status).toBe(200);

    const habits = await getHabits(today);
    expect(habits.find((h) => h.name === "运动")?.doneToday).toBe(false);

    const raw = await readFile(
      path.join(vaultDir, dailyRel(today)),
      "utf8"
    );
    expect(raw).toContain(`${SPORT}: false`);
  });

  it("date 支持昨天（补记）：落在昨日笔记，不影响今日状态", async () => {
    const res = await postCheck({ name: READ, date: yesterday });
    expect(res.status).toBe(200);

    const yHabits = await getHabits(yesterday);
    expect(yHabits.find((h) => h.name === "阅读")?.doneToday).toBe(true);

    const tHabits = await getHabits(today);
    expect(tHabits.find((h) => h.name === "阅读")?.doneToday).toBe(false);

    const raw = await readFile(
      path.join(vaultDir, dailyRel(yesterday)),
      "utf8"
    );
    expect(raw).toContain(`${READ}: true`);
  });

  it("非法参数返回 400", async () => {
    expect((await postCheck({ name: "", date: today })).status).toBe(400);
    expect((await postCheck({ name: SPORT, date: "2026/09/08" })).status).toBe(
      400
    );
    expect(
      (
        await GET(new Request("http://test/api/habits?date=not-a-date"))
      ).status
    ).toBe(400);
    expect((await deleteCheck(SPORT, "2026-13-99")).status).toBe(400);
  });
});
