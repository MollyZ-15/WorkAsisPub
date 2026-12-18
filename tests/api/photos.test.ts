import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, mkdir, rm, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import dayjs from "dayjs";
import { dailyRel } from "@/lib/vault/daily";
import { GET, POST } from "@/app/api/habits/photos/route";
import { GET as GET_ATTACHMENT } from "@/app/api/attachments/route";

// 实体 ID 契约:photos 接口的 habit 字段与 media 区块归属标记携带习惯 ID
const SPORT = "h_sport001";
const DRAW = "h_draw0001";

let vaultDir: string;

const today = dayjs().format("YYYY-MM-DD");
const yesterday = dayjs().subtract(1, "day").format("YYYY-MM-DD");

beforeEach(async () => {
  vaultDir = await mkdtemp(path.join(tmpdir(), "photos-api-vault-"));
  process.env.VAULT_PATH = vaultDir;
  await mkdir(path.join(vaultDir, "Personal"), { recursive: true });
  await writeFile(
    path.join(vaultDir, "Personal/habits.json"),
    JSON.stringify({
      habits: [
        { id: SPORT, name: "运动" },
        { id: DRAW, name: "画画" },
      ],
    })
  );
});

afterEach(async () => {
  delete process.env.VAULT_PATH;
  await rm(vaultDir, { recursive: true, force: true });
});

function upload(fields: Record<string, string | File>) {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.set(k, v);
  return POST(
    new Request("http://test/api/habits/photos", { method: "POST", body: form })
  );
}

const PNG_FILE = new File([new Uint8Array([0x89, 0x50, 1, 2])], "a.png", {
  type: "image/png",
});

describe("打卡照片 API", () => {
  it("上传后落盘按月目录、当日笔记含嵌入、GET 列表可见", async () => {
    const res = await upload({ habit: SPORT, date: today, file: PNG_FILE });
    expect(res.status).toBe(200);
    const { path: rel, url } = (await res.json()) as {
      path: string;
      url: string;
    };
    expect(rel.startsWith(`Personal/Attachments/Habits/${today.slice(0, 4)}/${today.slice(5, 7)}/`)).toBe(
      true
    );

    const note = await readFile(
      path.join(vaultDir, dailyRel(today)),
      "utf8"
    );
    expect(note).toContain(`![[${rel}]]`);
    expect(note).toContain("<!-- workasis:media:start -->");

    const list = await GET(
      new Request(`http://test/api/habits/photos?date=${today}`)
    );
    const body = (await list.json()) as {
      media: { path: string; habit?: string; url: string }[];
    };
    expect(body.media).toHaveLength(1);
    expect(body.media[0]?.path).toBe(rel);
    expect(body.media[0]?.habit).toBe(SPORT);
    expect(body.media[0]?.url).toBe(url);
  });

  it("date 支持昨天（补传）：落在昨日笔记", async () => {
    const res = await upload({ habit: DRAW, date: yesterday, file: PNG_FILE });
    expect(res.status).toBe(200);
    const note = await readFile(
      path.join(vaultDir, dailyRel(yesterday)),
      "utf8"
    );
    expect(note).toContain("![[");
    const todayList = (await (
      await GET(new Request(`http://test/api/habits/photos?date=${today}`))
    ).json()) as { media: unknown[] };
    expect(todayList.media).toHaveLength(0);
  });

  it("附件接口返回二进制与正确 content-type", async () => {
    const res = await upload({ habit: SPORT, date: today, file: PNG_FILE });
    const { url } = (await res.json()) as { url: string };

    const got = await GET_ATTACHMENT(new Request(`http://test${url}`));
    expect(got.status).toBe(200);
    expect(got.headers.get("content-type")).toBe("image/png");
    const bytes = new Uint8Array(await got.arrayBuffer());
    expect(bytes).toEqual(new Uint8Array([0x89, 0x50, 1, 2]));
  });

  it("非法参数返回 400/404", async () => {
    // 缺文件
    expect((await upload({ habit: SPORT, date: today })).status).toBe(400);
    // 缺 habit
    expect((await upload({ date: today, file: PNG_FILE })).status).toBe(400);
    // 非法日期
    expect(
      (await upload({ habit: SPORT, date: "2026/09/08", file: PNG_FILE }))
        .status
    ).toBe(400);
    // 不支持的类型
    expect(
      (
        await upload({
          habit: SPORT,
          date: today,
          file: new File(["x"], "a.txt", { type: "text/plain" }),
        })
      ).status
    ).toBe(400);
    expect(
      (
        await GET(new Request("http://test/api/habits/photos?date=bad"))
      ).status
    ).toBe(400);

    // 附件接口:穿越 / 根目录外 / 不存在
    for (const p of [
      "../secret.png",
      "Daily/2026/09/2026-09-08.md",
      "Personal/Attachments/../../secret.png",
      "Personal/Attachments/Habits/2026/09/nope.png",
      "Personal/Attachments/Habits/2026/09/x.txt",
    ]) {
      const r = await GET_ATTACHMENT(
        new Request(`http://test/api/attachments?path=${encodeURIComponent(p)}`)
      );
      expect([400, 404]).toContain(r.status);
    }
  });
});
