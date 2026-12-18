import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import dayjs from "dayjs";
import { GET } from "@/app/api/habits/[name]/route";
import { POST as checkIn } from "@/app/api/habits/route";
import { VaultStore } from "@/lib/vault/store";
import { dailyRel } from "@/lib/vault/daily";
import { DailyNotes } from "../vault/fact-fixture";
import { upsertHabitDef, deleteHabitDef } from "@/lib/habits/definitions";
import { rebuildIndex } from "@/lib/stats/habits";
import { dbPath } from "@/lib/env";
import type { HabitDetailView } from "@/lib/habits/detail";
import { parseFrontmatter } from "@/lib/vault/frontmatter";

let vaultDir: string;
let dataDir: string;
// 实体 ID 契约:详情/打卡接口的 name 与日记 frontmatter 键一律携带习惯 ID
let sportId: string;
let drawId: string;

const today = dayjs().format("YYYY-MM-DD");

beforeEach(async () => {
  vaultDir = await mkdtemp(path.join(tmpdir(), "detail-api-vault-"));
  dataDir = await mkdtemp(path.join(tmpdir(), "detail-api-data-"));
  process.env.VAULT_PATH = vaultDir;
  process.env.DATABASE_PATH = path.join(dataDir, "index.db");
  const store = new VaultStore(vaultDir);
  sportId = (await upsertHabitDef(store, {
    name: "运动",
    icon: "dumbbell",
    freq: "daily",
  })).id;
  drawId = (await upsertHabitDef(store, { name: "画画", freq: { type: "weekly", count: 3 } })).id;
});

afterEach(async () => {
  delete process.env.VAULT_PATH;
  delete process.env.DATABASE_PATH;
  await rm(vaultDir, { recursive: true, force: true });
  await rm(dataDir, { recursive: true, force: true });
});

function getDetail(name: string, range?: string) {
  const q = range !== undefined ? `?range=${range}` : "";
  return GET(new Request(`http://test/api/habits/${encodeURIComponent(name)}${q}`), {
    params: Promise.resolve({ name }),
  });
}

async function postCheck(name: string, date: string, note?: string) {
  return checkIn(
    new Request("http://test/api/habits", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name, date, ...(note !== undefined ? { note } : {}) }),
    })
  );
}

describe("习惯详情 API", () => {
  it("retains deleted detail with explicit false-record and quantity presence", async () => {
    const store = new VaultStore(vaultDir);
    await upsertHabitDef(store, { id: sportId, name: "运动", quantity: "q_pages001" });
    await store.updateText("Personal/quantities.json", () => JSON.stringify({ quantities: [{ id: "q_pages001", name: "pages" }] }));
    await store.createIfMissing(dailyRel(today), `---\nhabits: {${sportId}: false}\nquantities: {q_pages001: 0}\n---\n`);
    await rebuildIndex(store, dbPath());
    await deleteHabitDef(store, sportId);
    const response = await getDetail(sportId);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ deleted: true, recordedToday: true, doneToday: false, quantityRecordedToday: true, quantityTotal: 0, recordDates: [today], quantityRecordsByDate: { [today]: { total: 0, sourceManaged: false } } });
    const empty = await (await getDetail(drawId)).json();
    expect(empty).toMatchObject({ deleted: false, recordedToday: false, recordDates: [] });
    await upsertHabitDef(store, { id: drawId, name: "画画", quantity: "q_pages001" });
    await store.updateFrontmatter(dailyRel(today), data => { data.habit_sources = { [drawId]: { health: false } }; });
    expect((await (await getDetail(sportId)).json()).quantityRecordsByDate[today].sourceManaged).toBe(true);
  });

  it("POST noteOnly never adds a manual source and rejects an unrecorded date", async () => {
    const store = new VaultStore(vaultDir);
    await new DailyNotes(store).checkHabit(today, sportId, true, undefined, "health");
    await deleteHabitDef(store, sportId);
    const post = (date: string) => checkIn(new Request("http://test/api/habits", { method: "POST", body: JSON.stringify({ name: sportId, date, noteOnly: true, note: "edited" }) }));
    expect((await post(today)).status).toBe(200);
    expect(parseFrontmatter(await store.readFile(dailyRel(today))).data.habit_sources).toEqual({ [sportId]: { manual: false, health: true } });
    expect((await (await getDetail(sportId)).json()).completionSources).toEqual(["health"]);
    expect((await post("2026-01-01")).status).toBe(409);
    expect(await store.readTextIfExists(dailyRel("2026-01-01"))).toBeNull();
  });
  it.each([false, true])("reports another archived shared habit's source lock (deleted: %s)", async deleted => {
    const store = new VaultStore(vaultDir);
    await upsertHabitDef(store, { id: sportId, name: "运动", quantity: "q_pages001" });
    await upsertHabitDef(store, { id: drawId, name: "画画", quantity: "q_pages001", archived: true });
    if (deleted) await deleteHabitDef(store, drawId);
    await store.updateText("Personal/quantities.json", () => JSON.stringify({ quantities: [{ id: "q_pages001", name: "pages" }] }));
    await store.updateFrontmatter(dailyRel(today), data => {
      data.habits = { [sportId]: false, [drawId]: false };
      data.habit_sources = { [drawId]: { health: false } };
      data.quantities = { q_pages001: 0 };
    });
    await rebuildIndex(store, dbPath());
    const response = await getDetail(sportId);
    expect(response.status).toBe(200);
    expect((await response.json()).quantityRecordsByDate[today]).toEqual({ total: 0, sourceManaged: true });
  });
  it("exposes active sources per day without attributing manual history", async () => {
    const store = new VaultStore(vaultDir);
    const daily = new DailyNotes(store);
    await daily.checkHabit(today, sportId, true, undefined, "health");
    await daily.checkHabit("2026-01-02", sportId, true);
    await rebuildIndex(store, dbPath());
    const detail = await (await getDetail(sportId)).json();
    expect(detail.completionSources).toEqual(["health"]);
    expect(detail.completionSourcesByDate).toEqual({ [today]: ["health"] });
  });
  it("返回定义 + 三档统计 + 历史 + 强度分序列", async () => {
    const yesterday = dayjs().subtract(1, "day").format("YYYY-MM-DD");
    await postCheck(sportId, yesterday, "练背");
    await postCheck(sportId, today);

    const res = await getDetail(sportId);
    expect(res.status).toBe(200);
    const detail = (await res.json()) as HabitDetailView;

    expect(detail.id).toBe(sportId);
    expect(detail.name).toBe("运动");
    expect(detail.icon).toBe("dumbbell");
    expect(detail.freq).toBe("daily");
    expect(detail.archived).toBe(false);
    expect(detail.range).toBe("month");
    expect(detail.stats.yearCount).toBe(2);
    expect(detail.history.map((h) => h.date)).toEqual([yesterday, today]);
    expect(detail.history[0]).toMatchObject({ done: true, note: "练背" });
    // 强度分序列逐日到 today
    expect(detail.strength.length).toBeGreaterThanOrEqual(2);
    expect(detail.strength[detail.strength.length - 1].date).toBe(today);
    // 每天型无周期视图
    expect(detail.periods).toEqual([]);
    expect(detail.periodTarget).toBeUndefined();
  });

  it("频次型返回周期视图:每周型 8 周、每月型 6 月", async () => {
    // 频次定义经 rebuildIndex 同步进 habits 表后,周期视图才按频次口径计算
    await rebuildIndex(new VaultStore(vaultDir), dbPath());
    const res = await getDetail(drawId);
    const detail = (await res.json()) as HabitDetailView;
    expect(detail.periods).toHaveLength(8);
    expect(detail.periodTarget).toBe(3);
    expect(detail.periods[7].current).toBe(true);
  });

  it("range=year 与非法 range 的处理", async () => {
    const ok = await getDetail(sportId, "year");
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as HabitDetailView).range).toBe("year");
    expect((await getDetail(sportId, "week")).status).toBe(400);
  });

  it("习惯不存在返回 404", async () => {
    expect((await getDetail("h_nope0001")).status).toBe(404);
  });

  it("补卡任意过去日期后,历史与统计立即包含该日", async () => {
    const past = "2026-01-05";
    expect((await postCheck(sportId, past, "新年第一练")).status).toBe(200);

    const detail = (await (await getDetail(sportId)).json()) as HabitDetailView;
    expect(detail.history[0]).toMatchObject({
      date: past,
      done: true,
      note: "新年第一练",
    });
    expect(detail.stats.yearCount).toBe(1);
    // 强度分序列从首条记录(past)开始
    expect(detail.strength[0].date).toBe(past);
  });

  it("打卡照片:media 区块中归属该习惯的嵌入进入 photos,日志可据此标 📷", async () => {
    await postCheck(sportId, today);
    const store = new VaultStore(vaultDir);
    await new DailyNotes(store).appendMedia(
      today,
      "Personal/Attachments/Habits/2026/09/x.jpg",
      sportId
    );
    await new DailyNotes(store).appendMedia(
      today,
      "Personal/Attachments/Habits/2026/09/y.jpg",
      drawId
    );

    const detail = (await (await getDetail(sportId)).json()) as HabitDetailView;
    expect(detail.photos).toEqual([
      { date: today, path: "Personal/Attachments/Habits/2026/09/x.jpg" },
    ]);
  });

  it("归档习惯的详情仍可查看", async () => {
    await upsertHabitDef(new VaultStore(vaultDir), {
      id: sportId,
      name: "运动",
      archived: true,
    });
    const res = await getDetail(sportId);
    expect(res.status).toBe(200);
    expect(((await res.json()) as HabitDetailView).archived).toBe(true);
  });

  it("未打卡日期的 history 行为:checkHabit(false) 也落记录", async () => {
    // 直接落一篇 frontmatter 里 habits.<习惯ID> = false 的日记
    const d = dayjs().subtract(2, "day").format("YYYY-MM-DD");
    await new VaultStore(vaultDir).updateText(
      dailyRel(d),
      () => `---\nhabits:\n  ${sportId}: false\n---\n`
    );
    await rebuildIndex(new VaultStore(vaultDir), dbPath());
    const detail = (await (await getDetail(sportId)).json()) as HabitDetailView;
    expect(detail.history).toEqual([{ date: d, done: false, note: null }]);
  });
});
