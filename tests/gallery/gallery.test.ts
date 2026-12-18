import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { VaultStore } from "@/lib/vault/store";
import { saveHabitPhoto } from "@/lib/vault/attachments";
import { deleteHabitDef, upsertHabitDef } from "@/lib/habits/definitions";
import { DailyNotes } from "@/lib/vault/daily";
import {
  generateGallery,
  listCheckinPhotos,
  sanitizeGalleryTitle,
} from "@/lib/gallery/gallery";

let dir: string;
let store: VaultStore;

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]);

/** 建一个习惯定义(自动发放 ID),返回其 id——照片关联以 ID 为键。 */
async function defId(name: string): Promise<string> {
  return (await upsertHabitDef(store, { name })).id;
}

async function photo(date: string, habit: string): Promise<string> {
  return saveHabitPhoto(store, { date, habit, mime: "image/png", data: PNG });
}

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "gallery-"));
  store = new VaultStore(dir);
});
afterEach(() => rm(dir, { recursive: true, force: true }));

describe("listCheckinPhotos", () => {
  it("keeps deleted ID history and never assigns ambiguous legacy names to either reused identity", async () => {
    const old = await defId("Drawing");
    const saved = await photo("2026-09-01", old);
    await new DailyNotes(store).appendMedia("2026-09-02", "Personal/Attachments/legacy.png", "Drawing");
    await deleteHabitDef(store, old);
    const next = await defId("Drawing");
    expect(await listCheckinPhotos(store, { habit: old })).toEqual([
      { date: "2026-09-01", path: saved, habit: old, habitName: "Drawing" },
    ]);
    expect(await listCheckinPhotos(store, { habit: next })).toEqual([]);
    expect((await listCheckinPhotos(store, { habit: "Drawing" })).map(p => p.habit)).toEqual(["Drawing"]);
    const rel = await generateGallery(store, { title: "Deleted history", photos: await listCheckinPhotos(store) });
    expect(await store.readFile(rel)).toContain(`![[${saved}]] Drawing`);
  });
  it("rejects new photos for deleted habits without writing files", async () => {
    const id = await defId("Drawing");
    await deleteHabitDef(store, id);
    await expect(photo("2026-09-01", id)).rejects.toThrow(/deleted|unavailable/i);
    expect(await store.listFiles("Daily")).toEqual([]);
    expect(await store.listFiles("Personal/Attachments")).toEqual([]);
  });
  it("keeps archived habits resolvable and unknown associations readable without matching unrelated filters", async () => {
    const { id } = await upsertHabitDef(store, { name: "Archived", archived: true });
    const daily = new DailyNotes(store);
    await daily.appendMedia("2026-09-01", "Personal/Attachments/archived.png", id);
    await daily.appendMedia("2026-09-01", "Personal/Attachments/unknown.png", "Old habit");
    const photos = await listCheckinPhotos(store);
    expect(photos.map(({ habit, habitName }) => ({ habit, habitName }))).toEqual([
      { habit: id, habitName: "Archived" },
      { habit: "Old habit", habitName: "Old habit" },
    ]);
    expect(await listCheckinPhotos(store, { habit: "Missing" })).toEqual([]);
    const rel = await generateGallery(store, { title: "History", photos });
    expect(await store.readFile(rel)).toContain("![[Personal/Attachments/archived.png]] Archived");
    expect(await store.readFile(rel)).toContain("![[Personal/Attachments/unknown.png]] Old habit");
  });
  it("resolves ID and legacy-name associations for display and either filter without replacing stored references", async () => {
    const id = await defId("Drawing");
    const saved = await photo("2026-09-01", id);
    await new DailyNotes(store).appendMedia("2026-09-02", "Personal/Attachments/legacy.png", "Drawing");
    for (const habit of [id, "Drawing"]) {
      expect(await listCheckinPhotos(store, { habit })).toEqual([
        { date: "2026-09-01", path: saved, habit: id, habitName: "Drawing" },
        { date: "2026-09-02", path: "Personal/Attachments/legacy.png", habit: "Drawing", habitName: "Drawing" },
      ]);
    }
  });
  it("ignores archived copies and invalid dates without duplicating photos", async () => {
    const drawing = await defId("drawing");
    const saved = await photo("2026-09-01", drawing);
    const raw = await store.readFile("Daily/2026/09/2026-09-01.md");
    for (const file of [
      "Daily/archive/2026-09-01.md",
      "Daily/2026/08/2026-09-01.md",
      "Daily/2026/02/2026-02-30.md",
      "Daily/2026/09/not-a-date.md",
    ]) {
      await store.updateText(file, () => raw);
    }
    expect(await listCheckinPhotos(store)).toEqual([
      { date: "2026-09-01", path: saved, habit: drawing, habitName: "drawing" },
    ]);
  });

  it("汇总所有每日笔记的 media 区块并按日期升序", async () => {
    const drawing = await defId("画画");
    const sport = await defId("运动");
    const p1 = await photo("2026-09-08", drawing);
    const p2 = await photo("2026-08-01", sport);
    const p3 = await photo("2026-09-01", drawing);

    const all = await listCheckinPhotos(store);
    expect(all.map((p) => p.path)).toEqual([p2, p3, p1]);
    expect(all[0]).toMatchObject({ date: "2026-08-01", habit: sport });
  });

  it("按月份过滤", async () => {
    const drawing = await defId("画画");
    await photo("2026-08-31", drawing);
    const sep = await photo("2026-09-01", drawing);

    const list = await listCheckinPhotos(store, { month: "2026-09" });
    expect(list.map((p) => p.path)).toEqual([sep]);
  });

  it("按习惯过滤", async () => {
    const drawing = await defId("画画");
    const sport = await defId("运动");
    const draw = await photo("2026-09-01", drawing);
    await photo("2026-09-01", sport);

    const list = await listCheckinPhotos(store, { habit: drawing });
    expect(list.map((p) => p.path)).toEqual([draw]);
  });

  it("空 vault 返回空数组", async () => {
    expect(await listCheckinPhotos(store)).toEqual([]);
  });
});

describe("sanitizeGalleryTitle", () => {
  it("去掉路径与嵌入语法字符", () => {
    expect(sanitizeGalleryTitle("2026-画画作品集")).toBe("2026-画画作品集");
    expect(sanitizeGalleryTitle("a/b\\c:d*e?f\"g<h>i|j[k]")).toBe("abcdefghijk");
    expect(sanitizeGalleryTitle("  留白  压缩  ")).toBe("留白 压缩");
    expect(sanitizeGalleryTitle("///")).toBe("");
  });
});

describe("generateGallery", () => {
  it("按日期分组写 Gallery/<标题>.md,含 ![[...]] 嵌入", async () => {
    const drawing = await defId("画画");
    const p1 = await photo("2026-09-08", drawing);
    const p2 = await photo("2026-09-01", drawing);

    const rel = await generateGallery(store, {
      title: "2026-画画作品集",
      photos: [
        { date: "2026-09-08", path: p1, habit: drawing },
        { date: "2026-09-01", path: p2, habit: drawing },
      ],
    });

    expect(rel).toBe("Gallery/2026-画画作品集.md");
    const content = await store.readFile(rel);
    expect(content).toContain("# 2026-画画作品集");
    // 日期升序分组,9-01 在 9-08 前
    expect(content.indexOf("## 2026-09-01")).toBeLessThan(
      content.indexOf("## 2026-09-08")
    );
    expect(content).toContain(`![[${p1}]] 画画`);
    expect(content).toContain(`![[${p2}]] 画画`);
  });

  it("重名画册自动加序号不覆盖", async () => {
    const drawing = await defId("画画");
    const p1 = await photo("2026-09-08", drawing);
    const input = { title: "作品集", photos: [{ date: "2026-09-08", path: p1 }] };
    const first = await generateGallery(store, input);
    const second = await generateGallery(store, input);
    expect(first).toBe("Gallery/作品集.md");
    expect(second).toBe("Gallery/作品集-2.md");
    // 首份内容不被覆盖
    expect(await store.readFile(first)).toContain(`![[${p1}]]`);
  });

  it("空标题/空照片列表报错", async () => {
    const drawing = await defId("画画");
    const p1 = await photo("2026-09-08", drawing);
    await expect(
      generateGallery(store, { title: "///", photos: [{ date: "2026-09-08", path: p1 }] })
    ).rejects.toThrow("标题不能为空");
    await expect(
      generateGallery(store, { title: "x", photos: [] })
    ).rejects.toThrow("至少选择一张照片");
  });
});
