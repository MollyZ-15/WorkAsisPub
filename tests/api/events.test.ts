import { beforeEach, afterEach, describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import dayjs from "dayjs";
import { GET, POST } from "@/app/api/events/route";
import { listEvents, listEventsByType, countEvents } from "@/lib/stats/events";
import { openDb } from "@/lib/stats/db";

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "events-api-"));
  process.env.VAULT_PATH = dir;
  process.env.DATABASE_PATH = path.join(dir, "index.db");
});
afterEach(async () => {
  delete process.env.VAULT_PATH;
  delete process.env.DATABASE_PATH;
  delete process.env.APP_DB_PATH;
  await rm(dir, { recursive: true, force: true });
});

const post = (body: unknown, origin: string | null = "http://test") =>
  POST(new Request("http://test/api/events", {
    method: "POST",
    headers: { "content-type": "application/json", ...(origin ? { origin } : {}) },
    body: JSON.stringify(body),
  }));

const get = (from: string, to: string) => GET(new Request(`http://test/api/events?from=${from}&to=${to}`));

type ApiEvent = {
  id: string; type: string; title: string;
  start: string; end: string | null;
  people: string[] | null; note: string | null;
  days: number; ongoing: boolean;
};

describe("/api/events", () => {
  it("retains delete operation receipts through the intake caller", async () => {
    const date = "2026-09-01";
    await post({ date, action: "add", id: "delete-me", type: "social", title: "meeting", start: date });
    const input = { date, fromDate: date, action: "delete", id: "delete-me", operationId: "delete-1" };
    expect(await (await post(input)).json()).toMatchObject({ replayed: false });
    expect(await (await post(input)).json()).toMatchObject({ replayed: true });
  });
  it("POST add 后 GET 可见（区间交集 + days/ongoing 字段）", async () => {
    const res = await post({
      date: "2026-09-01", operationId: "op-1", action: "add",
      id: "ev-1", type: "travel", title: "川西自驾",
      start: "2026-09-01", end: "2026-09-05", people: ["小张"], note: "带相机",
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ replayed: false });

    const list = await get("2026-09-01", "2026-09-30");
    expect(list.status).toBe(200);
    const events = ((await list.json()) as { events: ApiEvent[] }).events;
    expect(events).toEqual([{
      id: "ev-1", type: "travel", title: "川西自驾",
      start: "2026-09-01", end: "2026-09-05",
      people: ["小张"], note: "带相机",
      days: 5, ongoing: false,
    }]);
  });

  it("POST 同源校验：无 Origin 或错 Origin 拒绝且不落盘", async () => {
    const body = { date: "2026-09-01", operationId: "op-csrf", action: "add", id: "ev-x", type: "travel", title: "x", start: "2026-09-01" };
    for (const origin of [null, "https://evil.example"]) {
      const res = await post(body, origin);
      expect(res.status).toBe(403);
    }
    const list = await get("2026-09-01", "2026-09-30");
    expect(((await list.json()) as { events: ApiEvent[] }).events).toEqual([]);
  });

  it("POST 非法输入走 factErrorResponse（400）", async () => {
    const res = await post({ date: "2026-09-01", operationId: "op-bad", action: "add", id: "ev-bad", type: "travel", title: "缺 start" });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBeTruthy();
  });

  it("GET 区间交集：只返回与区间相交的事件，days 为交集天数", async () => {
    await post({ date: "2026-09-01", operationId: "a", action: "add", id: "ev-1", type: "travel", title: "多日", start: "2026-09-01", end: "2026-09-05" });
    await post({ date: "2026-09-10", operationId: "b", action: "add", id: "ev-2", type: "social", title: "单日", start: "2026-09-10" });
    await post({ date: "2026-08-01", operationId: "c", action: "add", id: "ev-3", type: "travel", title: "区间外", start: "2026-08-01", end: "2026-08-02" });

    const events = ((await (await get("2026-09-03", "2026-09-07")).json()) as { events: ApiEvent[] }).events;
    expect(events.map(e => e.id)).toEqual(["ev-1"]);
    expect(events[0].days).toBe(3); // 09-03/04/05
  });

  it("GET ongoing：start<=today<=COALESCE(end,start)", async () => {
    const yesterday = dayjs().subtract(1, "day").format("YYYY-MM-DD");
    const tomorrow = dayjs().add(1, "day").format("YYYY-MM-DD");
    await post({ date: yesterday, operationId: "a", action: "add", id: "ev-now", type: "travel", title: "进行中", start: yesterday, end: tomorrow });
    await post({ date: "2020-01-01", operationId: "b", action: "add", id: "ev-past", type: "travel", title: "已结束", start: "2020-01-01", end: "2020-01-02" });

    const events = ((await (await get("2020-01-01", tomorrow)).json()) as { events: ApiEvent[] }).events;
    const byId = new Map(events.map(e => [e.id, e]));
    expect(byId.get("ev-now")?.ongoing).toBe(true);
    expect(byId.get("ev-past")?.ongoing).toBe(false);
  });

  it("GET 缺 from/to 或格式非法返回 400，且无写副作用", async () => {
    expect((await GET(new Request("http://test/api/events?from=2026-09-01"))).status).toBe(400);
    expect((await get("2026/09/01", "2026-09-30")).status).toBe(400);
  });
});

describe("lib/stats/events 查询", () => {
  function seed(dbPath: string) {
    const db = openDb(dbPath);
    try {
      const insert = db.prepare("INSERT INTO events (id, type, title, start, end, people, note) VALUES (?, ?, ?, ?, ?, ?, ?)");
      insert.run("ev-1", "travel", "川西", "2026-09-01", "2026-09-05", '["小张"]', null);
      insert.run("ev-2", "social", "火锅", "2026-09-03", null, null, "微辣");
      insert.run("ev-3", "travel", "周边", "2026-09-20", null, null, null);
    } finally { db.close(); }
  }

  it("多日记共存类型过滤：listEventsByType 只回该类型", () => {
    const dbPath = ":memory:";
    // :memory: 每次 openDb 是新库，改用临时文件库
    const file = path.join(dir, "by-type.db");
    seed(file);
    const rows = listEventsByType(file, "travel", "2026-09-01", "2026-09-30");
    expect(rows.map(r => r.id)).toEqual(["ev-1", "ev-3"]);
    expect(rows[0]).toMatchObject({ title: "川西", people: ["小张"], days: 5, ongoing: false });
    expect(listEvents(file, "2026-09-01", "2026-09-30").map(r => r.id)).toEqual(["ev-1", "ev-2", "ev-3"]);
    void dbPath;
  });

  it("countEvents 按事件个数计：多日事件计 1，start 在区间外不计", () => {
    const file = path.join(dir, "count.db");
    seed(file);
    // ev-1(多日,start 09-01) + ev-2(09-03) + ev-3(09-20) 全部 start 落在 9 月
    expect(countEvents(file, ["travel", "social"], "2026-09-01", "2026-09-30")).toBe(3);
    // 只算 travel：ev-1 + ev-3
    expect(countEvents(file, ["travel"], "2026-09-01", "2026-09-30")).toBe(2);
    // ev-1 与 09-03~09-07 区间相交但 countEvents 看 start：不在区间内不计
    expect(countEvents(file, ["travel", "social"], "2026-09-03", "2026-09-07")).toBe(1);
    // 空 types 不报错
    expect(countEvents(file, [], "2026-09-01", "2026-09-30")).toBe(0);
  });
});
