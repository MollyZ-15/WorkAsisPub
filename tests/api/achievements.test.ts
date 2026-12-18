import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, mkdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import dayjs from "dayjs";
import { GET, POST, DELETE } from "@/app/api/achievements/route";
import { rebuildIndex } from "@/lib/stats/habits";
import { VaultStore } from "@/lib/vault/store";
import { dailyRel } from "@/lib/vault/daily";
import { upsertHabitDef } from "@/lib/habits/definitions";

type WallItem = {
  kind: "achievement" | "derived";
  title?: string;
  date: string;
  type?: string;
  habit?: string;
  habitName?: string;
  goal?: string;
  value?: number;
  unit?: string;
};

let vaultDir: string;
let dataDir: string;

const today = dayjs().format("YYYY-MM-DD");

beforeEach(async () => {
  vaultDir = await mkdtemp(path.join(tmpdir(), "achievements-api-vault-"));
  dataDir = await mkdtemp(path.join(tmpdir(), "achievements-api-data-"));
  process.env.VAULT_PATH = vaultDir;
  process.env.DATABASE_PATH = path.join(dataDir, "index.db");
});

afterEach(async () => {
  delete process.env.VAULT_PATH;
  delete process.env.DATABASE_PATH;
  await rm(vaultDir, { recursive: true, force: true });
  await rm(dataDir, { recursive: true, force: true });
});

async function getItems(query = ""): Promise<WallItem[]> {
  const res = await GET(new Request(`http://test/api/achievements${query}`));
  expect(res.status).toBe(200);
  return ((await res.json()) as { items: WallItem[] }).items;
}

function post(payload: unknown) {
  return POST(
    new Request("http://test/api/achievements", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    })
  );
}

function del(payload: unknown) {
  return DELETE(
    new Request("http://test/api/achievements", {
      method: "DELETE",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    })
  );
}

describe("成就墙 API", () => {
  it("latest returns the requested bounded count in newest-first order", async () => {
    const store = new VaultStore(vaultDir);
    for (let day = 1; day <= 51; day++) {
      const date = dayjs("2026-01-01").add(day, "day").format("YYYY-MM-DD");
      await store.updateText(
        `Personal/Achievements/item-${day}.md`,
        () => `---\ntitle: item-${day}\ndate: ${date}\ntype: manual\n---\n`,
      );
    }
    for (const count of [1, 3, 12, 50]) {
      const items = await getItems(`?latest=${count}`);
      expect(items).toHaveLength(count);
      expect(items.every((item) => item.kind === "achievement")).toBe(true);
      expect(items.map((item) => item.title)).toEqual(
        Array.from({ length: count }, (_, i) => `item-${51 - i}`),
      );
    }
  });

  it.each(["", "0", "-1", "51", "99999999999999999999", "1.5", "3x", "NaN", "1e1", "0xC", " 3", "03", "3; DROP TABLE achievements"])(
    "rejects invalid latest=%s",
    async (latest) => {
      const response = await GET(new Request(`http://test/api/achievements?latest=${encodeURIComponent(latest)}`));
      expect(response.status).toBe(400);
    },
  );

  it("rejects repeated latest parameters and returns an empty recent list for an empty vault", async () => {
    expect((await GET(new Request("http://test/api/achievements?latest=3&latest=12"))).status).toBe(400);
    expect(await getItems("?latest=12")).toEqual([]);
  });

  it("POST 手动添加成就落 Achievements/ 单文件,GET 立即可见", async () => {
    const res = await post({
      title: "跑完第一个10公里",
      date: "2026-08-20",
      note: "配速 6'30",
      habit: "运动",
    });
    expect(res.status).toBe(200);

    const raw = await readFile(
      path.join(vaultDir, "Personal/Achievements/跑完第一个10公里.md"),
      "utf8"
    );
    expect(raw).toContain("date: 2026-08-20");
    expect(raw).toContain("type: manual");

    const items = await getItems();
    const item = items.find((i) => i.title === "跑完第一个10公里");
    expect(item).toMatchObject({
      kind: "achievement",
      type: "manual",
      date: "2026-08-20",
      habit: "运动",
    });
  });

  it("POST date 缺省为今天;title 为空/日期非法返回 400", async () => {
    const res = await post({ title: "无日期" });
    expect(res.status).toBe(200);
    expect((await getItems())[0].date).toBe(today);

    expect((await post({ title: "" })).status).toBe(400);
    expect((await post({ title: "x", date: "2026-13-99" })).status).toBe(400);
    expect((await post({ title: "x", note: 1 })).status).toBe(400);
  });

  it("DELETE 按 rel 删除成就,GET 不再返回;非法路径与缺失成就返回 400", async () => {
    await post({ title: "要删除", date: "2026-08-20" });
    await post({ title: "要保留", date: "2026-08-21" });

    const res = await del({ rel: "Personal/Achievements/要删除.md" });
    expect(res.status).toBe(200);
    expect((await res.json())).toEqual({ ok: true });

    const items = await getItems();
    expect(items.map((i) => i.title)).toEqual(["要保留"]);

    expect((await del({ rel: "Personal/Daily/2026-08-20.md" })).status).toBe(
      400,
    );
    expect(
      (await del({ rel: "Personal/Achievements/要删除.md" })).status,
    ).toBe(400);
    expect((await del({})).status).toBe(400);
  });

  it("GET 时间范围筛选:from/to 闭区间", async () => {
    await post({ title: "一月", date: "2026-01-15" });
    await post({ title: "三月", date: "2026-03-15" });
    await post({ title: "九月", date: "2026-09-01" });

    expect(
      (await getItems("?from=2026-03-01&to=2026-08-31")).map((i) => i.title)
    ).toEqual(["三月"]);
    expect((await getItems("?from=2026-01-01&to=2026-12-31"))).toHaveLength(3);
    expect(
      (
        await GET(new Request("http://test/api/achievements?from=bad"))
      ).status
    ).toBe(400);
  });

  it("GET 类型筛选:manual 只回落盘成就,streak 只回连续卡", async () => {
    await post({ title: "手动成就", date: today });

    // 造一个连续 3 天打卡的习惯,派生 streak 卡
    await mkdir(path.join(vaultDir, "Personal"), { recursive: true });
    const habit = await upsertHabitDef(new VaultStore(vaultDir), { name: "运动", freq: "daily" });
    await mkdir(path.join(vaultDir, "Daily"), { recursive: true });
    for (const off of [0, 1, 2]) {
      const date = dayjs().subtract(off, "day").format("YYYY-MM-DD");
      await new VaultStore(vaultDir).updateText(
        dailyRel(date),
        () => `---\nhabits:\n  ${habit.id}: true\n---\n`
      );
    }
    const store = new VaultStore(vaultDir);
    await rebuildIndex(store, process.env.DATABASE_PATH!);

    const manual = await getItems("?type=manual");
    expect(manual).toHaveLength(1);
    expect(manual[0].title).toBe("手动成就");

    const streak = await getItems("?type=streak");
    expect(streak).toHaveLength(1);
    expect(streak[0]).toMatchObject({
      kind: "derived",
      habit: habit.id,
      habitName: "运动",
      value: 3,
      unit: "天",
    });

    const all = await getItems();
    expect(await getItems("?latest=12")).toEqual(all);
    expect(await getItems("?latest=1")).toEqual(streak);
    expect(all.map((i) => i.kind).sort()).toEqual([
      "achievement",
      "derived",
    ]);

    expect(
      (await GET(new Request("http://test/api/achievements?type=nope"))).status
    ).toBe(400);
  });

  it("派生卡按 date=今天 参与时间范围筛选", async () => {
    await mkdir(path.join(vaultDir, "Personal"), { recursive: true });
    const habit = await upsertHabitDef(new VaultStore(vaultDir), { name: "运动", freq: "daily" });
    await mkdir(path.join(vaultDir, "Daily"), { recursive: true });
    for (const off of [0, 1, 2]) {
      const date = dayjs().subtract(off, "day").format("YYYY-MM-DD");
      await new VaultStore(vaultDir).updateText(
        dailyRel(date),
        () => `---\nhabits:\n  ${habit.id}: true\n---\n`
      );
    }
    await rebuildIndex(new VaultStore(vaultDir), process.env.DATABASE_PATH!);

    // 去年范围:派生卡(今天)不在内
    expect(
      await getItems("?from=2025-01-01&to=2025-12-31")
    ).toHaveLength(0);
    // 今年范围:在内
    expect(
      (await getItems(`?from=${today.slice(0, 4)}-01-01&to=${today}`)).some(
        (i) => i.kind === "derived"
      )
    ).toBe(true);
  });

  it("scope=home 过滤非节点派生卡，非法 scope 返回 400", async () => {
    await mkdir(path.join(vaultDir, "Personal"), { recursive: true });
    const habit = await upsertHabitDef(new VaultStore(vaultDir), {
      name: "运动",
      freq: "daily",
    });
    await mkdir(path.join(vaultDir, "Daily"), { recursive: true });
    const addDay = async (off: number) => {
      const date = dayjs().subtract(off, "day").format("YYYY-MM-DD");
      await new VaultStore(vaultDir).updateText(
        dailyRel(date),
        () => `---\nhabits:\n  ${habit.id}: true\n---\n`
      );
    };
    for (const off of [0, 1, 2, 3, 4, 5, 6, 7, 8]) await addDay(off);
    await rebuildIndex(new VaultStore(vaultDir), process.env.DATABASE_PATH!);

    expect(
      (await getItems()).filter((item) => item.kind === "derived")
    ).toHaveLength(1);
    expect(
      (await getItems("?scope=home")).filter(
        (item) => item.kind === "derived"
      )
    ).toEqual([]);

    await addDay(9);
    await rebuildIndex(new VaultStore(vaultDir), process.env.DATABASE_PATH!);
    expect(
      (await getItems("?scope=home")).filter(
        (item) => item.kind === "derived" && item.unit === "天"
      )
    ).toMatchObject([{ value: 10 }]);

    const invalid = await GET(
      new Request("http://test/api/achievements?scope=nope")
    );
    expect(invalid.status).toBe(400);
    expect(await invalid.json()).toEqual({ error: "scope 须为 home" });
  });
});
