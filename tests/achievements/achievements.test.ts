import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdtemp, readFile, rm, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { VaultStore } from "@/lib/vault/store";
import {
  achievementRel,
  createAchievement,
  createTypedAchievement,
  deleteAchievement,
  nextAchievementColor,
  listAchievements,
  parseAchievement,
} from "@/lib/achievements/achievements";

let dir: string;
let store: VaultStore;

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "vault-achievements-"));
  store = new VaultStore(dir);
});

afterEach(() => rm(dir, { recursive: true, force: true }));

describe("成就读写层", () => {
  it("cycles persisted text creations across manual, AI and goals regardless of date", async () => {
    const types = ["manual", "ai", "goal", "manual", "ai"] as const;
    const colors = ["purple", "pink", "blue", "mauve", "purple"];
    for (const [i, type] of types.entries()) {
      expect(await nextAchievementColor(store)).toBe(colors[i]);
      await listAchievements(store);
      expect(await nextAchievementColor(store)).toBe(colors[i]);
      const rel = await createTypedAchievement(store, {
        title: `Creation ${i}`,
        date: "2026-09-01",
        type,
      });
      expect(
        parseAchievement(rel, await store.readFile(rel)).image,
      ).toMatchObject({ color: colors[i] });
    }
    expect(await nextAchievementColor(new VaultStore(dir))).toBe("pink");
  });

  it("retains explicit colors but advances the text position, without rewriting legacy files", async () => {
    const legacy = "---\ndate: 2026-09-01\n---\nLegacy\n";
    const oldRel = await store.writeTextUnique(
      "Personal/Achievements/Legacy.md",
      legacy,
    );
    await createAchievement(store, {
      title: "Chosen",
      date: "2020-01-01",
      image: { mode: "text", title: "", text: "", color: "mauve" },
    });
    expect(await nextAchievementColor(store)).toBe("blue");
    expect(
      (await listAchievements(store)).achievements.find(
        (a) => a.title === "Chosen",
      )?.image,
    ).toMatchObject({ color: "mauve" });
    expect(await store.readFile(oldRel)).toBe(legacy);
  });

  it("serializes allocation across store instances and survives a failed save", async () => {
    const failed = vi
      .spyOn(store, "writeTextUnique")
      .mockRejectedValueOnce(new Error("disk full"));
    await expect(
      createAchievement(store, { title: "Failed", date: "2026-09-01" }),
    ).rejects.toThrow("disk full");
    failed.mockRestore();
    expect(await nextAchievementColor(store)).toBe("purple");
    const rels = await Promise.all(
      Array.from({ length: 6 }, () =>
        createAchievement(new VaultStore(dir), {
          title: "Same",
          date: "2026-09-01",
        }),
      ),
    );
    expect(new Set(rels).size).toBe(6);
    const colors = await Promise.all(
      rels.map(
        async (rel) => parseAchievement(rel, await store.readFile(rel)).image,
      ),
    );
    expect(colors.map((image) => image.mode === "text" && image.color)).toEqual(
      ["purple", "pink", "blue", "mauve", "purple", "pink"],
    );
  });

  it("createAchievement 落 Personal/Achievements/<title>.md 单文件", async () => {
    const rel = await createAchievement(store, {
      title: "跑完第一个10公里",
      date: "2026-09-01",
      note: "配速 6'30,比想象中轻松",
      goal: "跑量100公里",
      habit: "运动",
    });
    expect(rel).toBe("Personal/Achievements/跑完第一个10公里.md");

    const raw = await readFile(path.join(dir, rel), "utf8");
    expect(raw).toContain("date: 2026-09-01");
    expect(raw).toContain("type: manual");
    expect(raw).toContain("goal: 跑量100公里");
    expect(raw).toContain("habit: 运动");
    expect(raw).toContain("配速 6'30,比想象中轻松");
  });

  it("同名标题自动追加 -2 序号,不覆盖已有成就", async () => {
    const first = await createAchievement(store, {
      title: "早起",
      date: "2026-09-01",
    });
    const second = await createAchievement(store, {
      title: "早起",
      date: "2026-09-02",
    });
    expect(first).toBe("Personal/Achievements/早起.md");
    expect(second).toBe("Personal/Achievements/早起-2.md");

    const { achievements } = await listAchievements(store);
    expect(achievements).toHaveLength(2);
  });

  it("listAchievements 按日期倒序返回,正文与关联字段往返", async () => {
    await createAchievement(store, { title: "旧成就", date: "2026-01-05" });
    await createAchievement(store, {
      title: "新成就",
      date: "2026-09-01",
      note: "来源小记内容",
      habit: "阅读",
    });

    const { achievements, parseErrors } = await listAchievements(store);
    expect(parseErrors).toHaveLength(0);
    expect(achievements.map((a) => a.title)).toEqual(["新成就", "旧成就"]);
    expect(achievements[0].body).toBe("来源小记内容");
    expect(achievements[0].habit).toBe("阅读");
    expect(achievements[0].goal).toBeUndefined();
  });

  it("损坏文件进 parseErrors,不阻塞其他成就;缺 date 视为损坏", async () => {
    await mkdir(path.join(dir, "Personal/Achievements"), { recursive: true });
    await writeFile(
      path.join(dir, "Personal/Achievements/坏文件.md"),
      "---\ndate: [未闭合\n---\n",
      "utf8",
    );
    await writeFile(
      path.join(dir, "Personal/Achievements/没日期.md"),
      "---\ntype: manual\n---\n正文\n",
      "utf8",
    );
    await createAchievement(store, { title: "正常", date: "2026-09-01" });

    const { achievements, parseErrors } = await listAchievements(store);
    expect(achievements.map((a) => a.title)).toEqual(["正常"]);
    expect(parseErrors.map((e) => e.rel).sort()).toEqual([
      "Personal/Achievements/坏文件.md",
      "Personal/Achievements/没日期.md",
    ]);
  });

  it("parseAchievement 容忍未知 type(按 manual 处理)", () => {
    const a = parseAchievement(
      "Personal/Achievements/x.md",
      "---\ndate: 2026-09-01\ntype: 未来新类型\n---\n",
    );
    expect(a.type).toBe("manual");
  });

  it("achievementRel 去掉路径分隔符;空标题抛错", () => {
    expect(achievementRel("a/b\\c")).toBe("Personal/Achievements/abc.md");
    expect(() => achievementRel("  / ")).toThrow();
  });

  it("deleteAchievement 删除成就文件,照片成就的附件一起清理", async () => {
    const textRel = await createAchievement(store, {
      title: "文字成就",
      date: "2026-09-01",
    });
    await deleteAchievement(store, textRel);
    expect(await store.readTextIfExists(textRel)).toBeNull();

    await mkdir(path.join(dir, "Personal/Attachments/Achievements"), {
      recursive: true,
    });
    await writeFile(
      path.join(dir, "Personal/Attachments/Achievements/photo.png"),
      "fake-png",
    );
    const photoRel = "Personal/Achievements/照片成就.md";
    await store.updateText(
      photoRel,
      () =>
        "---\ntitle: 照片成就\ndate: 2026-09-01\ntype: manual\nimage:\n  mode: photo\n  path: Personal/Attachments/Achievements/photo.png\n  name: photo.png\n---\n",
    );
    await deleteAchievement(store, photoRel);
    expect(await store.readTextIfExists(photoRel)).toBeNull();
    expect(
      await store.readTextIfExists(
        "Personal/Attachments/Achievements/photo.png",
      ),
    ).toBeNull();
  });

  it("deleteAchievement 拒绝越界路径与缺失成就", async () => {
    await expect(
      deleteAchievement(store, "Personal/Daily/2026-09-01.md"),
    ).rejects.toThrow("非法的成就路径");
    await expect(
      deleteAchievement(store, "Personal/Achievements/../secret.md"),
    ).rejects.toThrow("非法的成就路径");
    await expect(
      deleteAchievement(store, "Personal/Achievements/不存在.md"),
    ).rejects.toThrow("成就不存在");
  });
});
