import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import dayjs from "dayjs";
import { GET, POST as checkIn } from "@/app/api/habits/route";
import { GET as getDefinitions, POST } from "@/app/api/habits/definitions/route";
import { PUT, DELETE } from "@/app/api/habits/definitions/[name]/route";
import { GET as getDetail, DELETE as uncheck } from "@/app/api/habits/[name]/route";
import { openDb } from "@/lib/stats/db";

type HabitItem = {
  name: string;
  icon: string;
  freq: unknown;
  doneToday: boolean;
  streak: number;
  monthRate: number;
  goal?: string;
  promptForNote: boolean;
};

// 实体 ID 契约:definitions 的 PUT/DELETE 路径段、打卡接口的 name 字段一律携带习惯 ID
const SPORT = "h_sport001";
const UNKNOWN = "h_nope0001";

let vaultDir: string;
let dataDir: string;

const today = dayjs().format("YYYY-MM-DD");

beforeEach(async () => {
  vaultDir = await mkdtemp(path.join(tmpdir(), "defs-api-vault-"));
  dataDir = await mkdtemp(path.join(tmpdir(), "defs-api-data-"));
  process.env.VAULT_PATH = vaultDir;
  process.env.DATABASE_PATH = path.join(dataDir, "index.db");
  await mkdir(path.join(vaultDir, "Personal"), { recursive: true });
  await writeFile(
    path.join(vaultDir, "Personal/habits.json"),
    JSON.stringify({ habits: [{ id: SPORT, name: "运动", icon: "dumbbell", freq: "daily" }] })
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

function postDef(payload: unknown) {
  return POST(
    new Request("http://test/api/habits/definitions", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    })
  );
}

function putDef(name: string, payload: unknown) {
  return PUT(
    new Request(`http://test/api/habits/definitions/${encodeURIComponent(name)}`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    }),
    { params: Promise.resolve({ name }) }
  );
}

function deleteDef(name: string) {
  return DELETE(
    new Request(`http://test/api/habits/definitions/${encodeURIComponent(name)}`, {
      method: "DELETE",
    }),
    { params: Promise.resolve({ name }) }
  );
}

describe("习惯定义 API", () => {
  it.each(["blue", "#eeddcc:#654321"])("persists icon tint %s through create, edit, list and detail", async iconTint => {
    const created = await postDef({ name: "Tinted", iconTint });
    expect(created.status).toBe(200);
    const { result } = await created.json();
    expect(await getHabits()).toContainEqual(expect.objectContaining({ name: "Tinted", iconTint }));
    expect((await putDef(result.id, { iconTint: "#eef2ff:#123456", expected: { iconTint } })).status).toBe(200);
    expect((await putDef(result.id, { icon: "star" })).status).toBe(200);
    const detail = await getDetail(new Request(`http://test/api/habits/${result.id}`), { params: Promise.resolve({ name: result.id }) });
    expect(JSON.stringify(await detail.json())).toContain('"iconTint":"#eef2ff:#123456"');
    expect(JSON.parse(await readFile(path.join(vaultDir, "Personal/habits.json"), "utf8")).habits).toContainEqual(expect.objectContaining({ id: result.id, iconTint: "#eef2ff:#123456" }));
    expect((await putDef(result.id, { iconTint: "rose", expected: { iconTint: "blue" } })).status).toBe(409);
    expect((await getHabits()).find(h => h.name === "运动")).not.toHaveProperty("iconTint");
  });

  it.each(["red", "#123456", "#fff:#000", "url(x)", 42, null])("rejects invalid iconTint %s", async iconTint => {
    expect((await postDef({ name: "Invalid tint", iconTint })).status).toBe(400);
    expect((await putDef(SPORT, { iconTint })).status).toBe(400);
  });
  it("DELETE is terminal and idempotent without rebuilding historical projections", async () => {
    await checkIn(new Request("http://test/api/habits", { method: "POST", body: JSON.stringify({ name: SPORT, date: today }) }));
    const db = openDb(process.env.DATABASE_PATH!);
    db.exec("CREATE TRIGGER forbid_rebuild BEFORE DELETE ON habit_checks BEGIN SELECT RAISE(FAIL, 'no rebuild'); END;");
    db.close();
    expect((await deleteDef(SPORT)).status).toBe(200);
    expect((await deleteDef(SPORT)).status).toBe(200);
    expect((await putDef(SPORT, { archived: false })).status).toBe(409);
    expect((await getDetail(new Request(`http://test/api/habits/${SPORT}`), { params: Promise.resolve({ name: SPORT }) })).status).toBe(200);
  });
  it("PUT preserves operation receipts and rejects stale expected edits", async () => {
    const edit = { icon: "book", operationId: "edit", expected: { icon: "dumbbell" } };
    expect((await putDef(SPORT, edit)).status).toBe(200);
    expect((await putDef(SPORT, { icon: "later" })).status).toBe(200);
    expect((await putDef(SPORT, edit)).status).toBe(200);
    expect((await getHabits())[0].icon).toBe("later");
    expect((await putDef(SPORT, { ...edit, operationId: "stale" })).status).toBe(409);
  });
  it("promptForNote stays enabled for existing habits and defaults off for new habits", async () => {
    expect((await getHabits())[0].promptForNote).toBe(true);
    const created = await postDef({ name: "Reading" });
    expect(created.status).toBe(200);
    const createdBody = await created.json();
    expect(createdBody.habits).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: "Reading", promptForNote: false }),
    ]));
    const readingId = createdBody.result.id as string;
    const detail = await getDetail(new Request(`http://test/api/habits/${readingId}`), {
      params: Promise.resolve({ name: readingId }),
    });
    expect((await detail.json()).promptForNote).toBe(false);
  });

  it("promptForNote survives persistence, unrelated edits, detail and check-in responses", async () => {
    const created = await postDef({ name: "Reading", promptForNote: false });
    expect(created.status).toBe(200);
    const createdBody = await created.json();
    expect(createdBody.habits).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: "Reading", promptForNote: false }),
    ]));
    const readingId = createdBody.result.id as string;
    expect((await putDef(readingId, { icon: "book" })).status).toBe(200);
    const stored = JSON.parse(await readFile(path.join(vaultDir, "Personal/habits.json"), "utf8"));
    expect(stored.habits).toContainEqual({ id: readingId, name: "Reading", icon: "book", promptForNote: false });
    expect((await (await getDefinitions()).json()).habits).toContainEqual({
      id: readingId, name: "Reading", icon: "book", promptForNote: false,
    });
    expect((await getHabits()).find((h) => h.name === "Reading")?.promptForNote).toBe(false);
    const detail = await getDetail(new Request(`http://test/api/habits/${readingId}`), {
      params: Promise.resolve({ name: readingId }),
    });
    expect((await detail.json()).promptForNote).toBe(false);

    const checked = await checkIn(new Request("http://test/api/habits", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: readingId, date: today }),
    }));
    expect(checked.status).toBe(200);
    expect((await checked.json()).habits).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: "Reading", doneToday: true, promptForNote: false }),
    ]));
    const unchecked = await uncheck(new Request(`http://test/api/habits/${readingId}?date=${today}`, {
      method: "DELETE",
    }), { params: Promise.resolve({ name: readingId }) });
    expect(unchecked.status).toBe(200);
    expect((await unchecked.json()).habits).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: "Reading", doneToday: false, promptForNote: false }),
    ]));

    const enabled = await putDef(readingId, { promptForNote: true });
    expect(enabled.status).toBe(200);
    expect((await enabled.json()).habits).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: "Reading", promptForNote: true }),
    ]));
    expect((await (await getDefinitions()).json()).habits).toContainEqual({
      id: readingId, name: "Reading", icon: "book", promptForNote: true,
    });
  });

  it.each([null, "false", 0, [], {}])("rejects non-boolean promptForNote: %j", async (promptForNote) => {
    expect((await postDef({ name: "Reading", promptForNote })).status).toBe(400);
    expect((await putDef(SPORT, { promptForNote })).status).toBe(400);
  });

  it("GET 返回所有定义,包括已归档习惯及其元数据", async () => {
    const created = await postDef({ name: "画画", icon: "palette", freq: 3 });
    expect(created.status).toBe(200);
    const drawId = (await created.json()).result.id as string;
    expect((await putDef(SPORT, { archived: true })).status).toBe(200);

    const res = await getDefinitions();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      habits: [
        { id: SPORT, name: "运动", icon: "dumbbell", freq: "daily", archived: true },
        { id: drawId, name: "画画", icon: "palette", freq: 3, promptForNote: false },
      ],
    });
  });

  it("GET 在恢复和删除后返回最新定义", async () => {
    expect((await putDef(SPORT, { archived: true })).status).toBe(200);
    expect((await putDef(SPORT, { archived: false })).status).toBe(200);
    expect(await (await getDefinitions()).json()).toEqual({
      habits: [{ id: SPORT, name: "运动", icon: "dumbbell", freq: "daily" }],
    });

    expect((await deleteDef(SPORT)).status).toBe(200);
    expect(await (await getDefinitions()).json()).toEqual({ habits: [{ id: SPORT, name: "运动", icon: "dumbbell", freq: "daily", deleted: true }] });
  });

  it("GET 定义文件缺失时返回空列表", async () => {
    await rm(path.join(vaultDir, "Personal/habits.json"));
    const res = await getDefinitions();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ habits: [] });
  });

  it("POST 新建习惯后 GET 立即可见,无需手编 habits.json", async () => {
    const res = await postDef({
      name: "画画",
      icon: "palette",
      freq: { type: "weekly", count: 3 },
    });
    expect(res.status).toBe(200);

    const habits = await getHabits();
    const drawing = habits.find((h) => h.name === "画画");
    expect(drawing?.icon).toBe("palette");
    expect(drawing?.freq).toEqual({ type: "weekly", count: 3 });
    expect(drawing?.doneToday).toBe(false);
    // 已有习惯不受影响
    expect(habits.find((h) => h.name === "运动")?.freq).toBe("daily");
  });

  it("POST 同名习惯返回 409(改名/编辑走 PUT)", async () => {
    expect((await postDef({ name: "运动", freq: "daily" })).status).toBe(409);
  });

  it("POST 非法参数返回 400", async () => {
    expect((await postDef({ name: "", freq: "daily" })).status).toBe(400);
    expect((await postDef({ name: "画画", freq: "每小时" })).status).toBe(400);
    expect(
      (await postDef({ name: "画画", freq: { type: "yearly" } })).status
    ).toBe(400);
  });

  it("PUT 编辑频次/图标后,GET 口径随之更新", async () => {
    const res = await putDef(SPORT, {
      icon: "bike",
      freq: { type: "weekly", count: 4 },
    });
    expect(res.status).toBe(200);

    const habits = await getHabits();
    const sport = habits.find((h) => h.name === "运动");
    expect(sport?.icon).toBe("bike");
    expect(sport?.freq).toEqual({ type: "weekly", count: 4 });
  });

  it("PUT 不存在的习惯返回 404", async () => {
    expect((await putDef(UNKNOWN, { icon: "x" })).status).toBe(404);
  });

  it("PUT archived:true 后习惯从打卡列表消失;archived:false 恢复", async () => {
    expect((await putDef(SPORT, { archived: true })).status).toBe(200);
    let habits = await getHabits();
    expect(habits.find((h) => h.name === "运动")).toBeUndefined();

    expect((await putDef(SPORT, { archived: false })).status).toBe(200);
    habits = await getHabits();
    expect(habits.find((h) => h.name === "运动")).toBeDefined();
  });

  it("PUT archived 非布尔返回 400", async () => {
    expect((await putDef(SPORT, { archived: "是" })).status).toBe(400);
  });

  it("DELETE 只删定义:列表不再出现,当日笔记 frontmatter 的打卡记录不动", async () => {
    // 先打一次卡,让 Daily 笔记留下 habits 记录(键为习惯 ID)
    const res = await checkIn(
      new Request("http://test/api/habits", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: SPORT, date: today }),
      })
    );
    expect(res.status).toBe(200);

    expect((await deleteDef(SPORT)).status).toBe(200);
    const habits = await getHabits();
    expect(habits.find((h) => h.name === "运动")).toBeUndefined();

    // 历史记录保留在当日笔记 frontmatter
    const daily = await readFile(
      path.join(vaultDir, "Daily", today.slice(0, 4), today.slice(5, 7), `${today}.md`),
      "utf8"
    );
    expect(daily).toContain(`${SPORT}: true`);
  });

  it("DELETE 不存在的习惯返回 404", async () => {
    expect((await deleteDef(UNKNOWN)).status).toBe(404);
  });
});
