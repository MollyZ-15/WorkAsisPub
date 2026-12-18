import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import dayjs from "dayjs";
import { GET, POST } from "@/app/api/achievements/route";
import { GET as pendingGET } from "@/app/api/achievements/pending/route";
import { addCandidate, listPending } from "@/lib/achievements/pending";
import { wallView, wallViewDetailed } from "@/lib/achievements/view";
import { listAchievements } from "@/lib/achievements/achievements";
import { rebuildIndex } from "@/lib/stats/habits";
import { VaultStore } from "@/lib/vault/store";
import type { WallItem } from "@/lib/achievements/view";

/**
 * 成就的归属隔离(spec work-mode/domain-isolation)。
 *
 * 归属由**产生入口**决定,存在权威来源(vault 条目 / app.db 队列),
 * 不从正文推断;既有数据缺省即 Life,且不跑任何回填。
 */

const ACHIEVEMENTS = "Personal/Achievements";
const today = dayjs().format("YYYY-MM-DD");

let vaultDir: string;
let dataDir: string;
let indexDb: string;

beforeEach(async () => {
  vaultDir = await mkdtemp(path.join(tmpdir(), "achievements-domain-vault-"));
  dataDir = await mkdtemp(path.join(tmpdir(), "achievements-domain-data-"));
  indexDb = path.join(dataDir, "index.db");
  process.env.VAULT_PATH = vaultDir;
  process.env.DATABASE_PATH = indexDb;
});

afterEach(async () => {
  delete process.env.VAULT_PATH;
  delete process.env.DATABASE_PATH;
  await rm(vaultDir, { recursive: true, force: true });
  await rm(dataDir, { recursive: true, force: true });
});

function store(): VaultStore {
  return new VaultStore(vaultDir);
}

async function getWall(query = ""): Promise<{ items: WallItem[]; hiddenByDomain: number }> {
  const res = await GET(new Request(`http://test/api/achievements${query}`));
  expect(res.status).toBe(200);
  return (await res.json()) as { items: WallItem[]; hiddenByDomain: number };
}

async function getTitles(query = ""): Promise<string[]> {
  const { items } = await getWall(query);
  return items
    .filter((item): item is Extract<WallItem, { kind: "achievement" }> => item.kind === "achievement")
    .map((item) => item.title)
    .sort();
}

function post(payload: unknown) {
  return POST(
    new Request("http://test/api/achievements", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    }),
  );
}

/** 直接落一篇「引入归属之前」写下的成就文件:没有 domain 字段。 */
async function writeLegacy(title: string, body = "旧记录"): Promise<string> {
  await mkdir(path.join(vaultDir, ACHIEVEMENTS), { recursive: true });
  const rel = `${ACHIEVEMENTS}/${title}.md`;
  await writeFile(
    path.join(vaultDir, rel),
    `---\ntitle: ${title}\ndate: 2026-01-02\ntype: manual\nnote: ""\nimage:\n  mode: text\n  title: ${title}\n  text: ""\n---\n\n${body}\n`,
    "utf8",
  );
  return rel;
}

describe("既有数据默认为 Life 且不迁移", () => {
  it("没有 domain 字段的旧成就读作 life,在生活模式默认视图里照常出现", async () => {
    await writeLegacy("旧成就");
    const { achievements } = await listAchievements(store());
    expect(achievements).toHaveLength(1);
    expect(achievements[0].domain).toBe("life");
    expect(await getTitles()).toEqual(["旧成就"]);
  });

  it("读一遍不改写文件——没有回填动作", async () => {
    const rel = await writeLegacy("旧成就");
    const before = await readFile(path.join(vaultDir, rel), "utf8");
    await getWall();
    await wallView(store(), indexDb, today, { domain: "life" });
    expect(await readFile(path.join(vaultDir, rel), "utf8")).toBe(before);
  });

  it("待确认队列的既有库靠 ADD COLUMN 的默认值补齐,不跑 UPDATE", async () => {
    // 手搓一个引入归属之前的库:achievement_candidates 没有 domain 列。
    const appDb = path.join(dataDir, "app.db");
    const legacy = new Database(appDb);
    legacy.exec(`
      CREATE TABLE achievement_candidates (
        id TEXT PRIMARY KEY, kind TEXT NOT NULL, title TEXT NOT NULL,
        date TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', source TEXT NOT NULL DEFAULT '',
        goal TEXT, habit TEXT, fingerprint TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending', created_at TEXT NOT NULL, resolved_at TEXT
      );
    `);
    legacy
      .prepare(
        `INSERT INTO achievement_candidates (id, kind, title, date, note, source, fingerprint, status, created_at)
         VALUES ('ai:old', 'ai', '旧候选', '2026-01-02', '', '', 'ai:旧候选', 'pending', '2026-01-02T00:00:00.000Z')`,
      )
      .run();
    legacy.close();

    const items = listPending(appDb, "life");
    expect(items.map((item) => item.title)).toEqual(["旧候选"]);
    expect(items[0].domain).toBe("life");

    // 列确实补上了,且是带默认值补的(SQLite 不允许给既有行写别的值)。
    const db = new Database(appDb, { readonly: true });
    const cols = db.prepare("PRAGMA table_info(achievement_candidates)").all() as {
      name: string;
      dflt_value: string | null;
      notnull: number;
    }[];
    db.close();
    const domain = cols.find((c) => c.name === "domain");
    expect(domain).toMatchObject({ notnull: 1, dflt_value: "'life'" });
  });
});

describe("归属由产生入口决定", () => {
  it("工作侧入口加的成就落 domain: work", async () => {
    await post({ title: "交付上线", date: today, domain: "work" });
    const { achievements } = await listAchievements(store());
    expect(achievements[0].domain).toBe("work");
    expect(await readFile(path.join(vaultDir, `${ACHIEVEMENTS}/交付上线.md`), "utf8")).toContain(
      "domain: work",
    );
  });

  it("生活侧入口不写 domain 字段——文件与本变更之前逐字节相同", async () => {
    await post({ title: "跑了 10 公里", date: today });
    await post({ title: "读了 10 本书", date: today, domain: "life" });
    const a = await readFile(path.join(vaultDir, `${ACHIEVEMENTS}/跑了 10 公里.md`), "utf8");
    const b = await readFile(path.join(vaultDir, `${ACHIEVEMENTS}/读了 10 本书.md`), "utf8");
    expect(a).not.toContain("domain");
    // 显式 life 与缺省 life 产出同一份文件(标题与文字图配色本就不同,归一掉再看)。
    const shape = (raw: string, title: string) =>
      raw.replaceAll(title, "X").replace(/color: \w+/, "color: X");
    expect(shape(a, "跑了 10 公里")).toBe(shape(b, "读了 10 本书"));
  });

  it("正文提到另一模式的内容,归属不变", async () => {
    await post({
      title: "季度汇报",
      date: today,
      domain: "work",
      note: "汇报里引用了生活侧的习惯打卡数据",
    });
    await post({ title: "周末露营", date: today, note: "顺带想了个工作项目的点子" });
    const { achievements } = await listAchievements(store());
    const byTitle = new Map(achievements.map((a) => [a.title, a.domain]));
    expect(byTitle.get("季度汇报")).toBe("work");
    expect(byTitle.get("周末露营")).toBe("life");
  });

  it("队列候选带着入队时的归属上墙", async () => {
    const appDb = path.join(dataDir, "app.db");
    addCandidate(appDb, {
      kind: "ai",
      title: "拿下客户",
      date: today,
      note: "",
      source: "",
      fingerprint: "ai:拿下客户",
      domain: "work",
    });
    expect(listPending(appDb, "work").map((c) => c.title)).toEqual(["拿下客户"]);
    expect(listPending(appDb, "life")).toEqual([]);
    expect(listPending(appDb, "all")).toHaveLength(1);
  });
});

describe("按模式过滤查询", () => {
  beforeEach(async () => {
    await writeLegacy("旧成就");
    await post({ title: "交付上线", date: today, domain: "work" });
  });

  it("缺省按生活侧过滤,并报出被挡掉的条数", async () => {
    const wall = await getWall();
    expect(wall.items.map((i) => i.kind === "achievement" && i.title)).toEqual(["旧成就"]);
    expect(wall.hiddenByDomain).toBe(1);
  });

  it("domain=work 只看工作侧", async () => {
    expect(await getTitles("?domain=work")).toEqual(["交付上线"]);
  });

  it("domain=all 两域都看", async () => {
    const wall = await getWall("?domain=all");
    expect(wall.items).toHaveLength(2);
    // 「全部显示」时不计隐藏,否则界面会报出并不存在的隐藏条数。
    expect(wall.hiddenByDomain).toBe(0);
  });

  it("非法 domain 报 400", async () => {
    const res = await GET(new Request("http://test/api/achievements?domain=both"));
    expect(res.status).toBe(400);
  });

  it("从「全部显示」切回默认,过滤恢复", async () => {
    expect(await getTitles("?domain=all")).toHaveLength(2);
    expect(await getTitles("?domain=life")).toEqual(["旧成就"]);
  });

  it("带上时间与类型筛选后归属依然生效", async () => {
    // 旧成就的日期是 2026-01-02,今天的窗口里只剩工作侧那条。
    expect(await getTitles(`?from=${today}&to=${today}&domain=life`)).toEqual([]);
    expect(await getTitles(`?from=${today}&to=${today}&domain=work`)).toEqual(["交付上线"]);
    expect(await getTitles("?from=2026-01-01&domain=life")).toEqual(["旧成就"]);
    expect(await getTitles("?type=manual&domain=work")).toEqual(["交付上线"]);
  });

  it("派生活卡按生活域处理,工作模式下不显示", async () => {
    const items = await wallView(store(), indexDb, today, { domain: "work" });
    expect(items.every((item) => item.domain === "work")).toBe(true);
  });
});

describe("归属存在权威来源,重建索引不丢", () => {
  it("重建统计索引后归属不变", async () => {
    await post({ title: "交付上线", date: today, domain: "work" });
    await rebuildIndex(store(), indexDb);
    const { items, hiddenByDomain } = await wallViewDetailed(store(), indexDb, today, {
      domain: "work",
    });
    expect(items.map((i) => (i.kind === "achievement" && i.domain))).toEqual(["work"]);
    expect(hiddenByDomain).toBe(0);
  });
});

describe("待确认队列按模式过滤", () => {
  it("生活模式看不到工作归属的候选", async () => {
    const appDb = path.join(dataDir, "app.db");
    addCandidate(appDb, {
      kind: "ai", title: "工作候选", date: today, note: "", source: "",
      fingerprint: "ai:工作候选", domain: "work",
    });
    addCandidate(appDb, {
      kind: "ai", title: "生活候选", date: today, note: "", source: "",
      fingerprint: "ai:生活候选",
    });

    const life = await pendingGET(new Request("http://test/api/achievements/pending"));
    expect(life.status).toBe(200);
    expect(((await life.json()) as { items: { title: string }[] }).items.map((i) => i.title)).toEqual([
      "生活候选",
    ]);

    const work = await pendingGET(
      new Request("http://test/api/achievements/pending?domain=work"),
    );
    expect(((await work.json()) as { items: { title: string }[] }).items.map((i) => i.title)).toEqual([
      "工作候选",
    ]);
  });
});
