import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { VaultStore } from "@/lib/vault/store";
import { DailyNotes } from "@/lib/vault/daily";
import { saveHabitPhoto, ATTACHMENTS_ROOT } from "@/lib/vault/attachments";

let dir: string;
let store: VaultStore;

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]);

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "attachments-"));
  store = new VaultStore(dir);
  await store.updateText("Personal/habits.json", () => JSON.stringify({ habits: [
    { id: "h_sport001", name: "运动" }, { id: "h_paint001", name: "画画" }, { id: "h_ab-cd_12", name: "../etc<pwd>" },
  ] }));
});
afterEach(() => { vi.useRealTimers(); return rm(dir, { recursive: true, force: true }); });

describe("打卡照片写盘", () => {
  it("照片落 Personal/Attachments/Habits/YYYY/MM/ 且当日笔记 media 区块含嵌入", async () => {
    const rel = await saveHabitPhoto(store, {
      date: "2026-09-08",
      habit: "h_sport001",
      mime: "image/png",
      data: PNG,
    });

    expect(rel.startsWith(`${ATTACHMENTS_ROOT}/Habits/2026/09/`)).toBe(true);
    expect(rel).toContain("h_sport001-20260908-");
    expect(rel.endsWith(".png")).toBe(true);
    const bytes = await store.readBinary(rel);
    expect(bytes).not.toBeNull();
    expect(new Uint8Array(bytes!)).toEqual(PNG);

    const note = await readFile(path.join(dir, "Daily/2026/09/2026-09-08.md"), "utf8");
    expect(note).toContain("<!-- workasis:media:start -->");
    expect(note).toContain(`![[${rel}]] <!-- habit:h_sport001 -->`);
  });

  it("同名照片自动去重不覆盖", async () => {
    // 同一秒内同名上传两次：固定时钟，避免慢机器上的跨秒偶发失败。
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-09-08T12:00:00Z"));
    const a = await saveHabitPhoto(store, {
      date: "2026-09-08",
      habit: "h_sport001",
      mime: "image/jpeg",
      data: new Uint8Array([1]),
    });
    const b = await saveHabitPhoto(store, {
      date: "2026-09-08",
      habit: "h_sport001",
      mime: "image/jpeg",
      data: new Uint8Array([2]),
    });
    expect(a).not.toBe(b);
    expect(b.endsWith("-2.jpg")).toBe(true);
    expect(new Uint8Array((await store.readBinary(a))!)).toEqual(
      new Uint8Array([1])
    );
    expect(new Uint8Array((await store.readBinary(b))!)).toEqual(
      new Uint8Array([2])
    );
  });

  it("readMedia 按写入顺序读回路径与习惯", async () => {
    await saveHabitPhoto(store, {
      date: "2026-09-08",
      habit: "h_sport001",
      mime: "image/png",
      data: PNG,
    });
    await saveHabitPhoto(store, {
      date: "2026-09-08",
      habit: "h_paint001",
      mime: "image/webp",
      data: PNG,
    });

    const media = await new DailyNotes(store).readMedia("2026-09-08");
    expect(media).toHaveLength(2);
    expect(media[0]?.habit).toBe("h_sport001");
    expect(media[1]?.habit).toBe("h_paint001");
    expect(media[0]?.path).toContain("h_sport001");
    // 无照片的日期返回空
    expect(await new DailyNotes(store).readMedia("2026-09-07")).toEqual([]);
  });

  it("uses the lossless identity even when the display name contains path syntax", async () => {
    const rel = await saveHabitPhoto(store, {
      date: "2026-09-08",
      habit: "h_ab-cd_12",
      mime: "image/png",
      data: PNG,
    });
    expect(rel.startsWith(`${ATTACHMENTS_ROOT}/Habits/2026/09/`)).toBe(true);
    expect(rel).not.toContain("..");
    expect(rel).not.toContain("/etc");

    const media = await new DailyNotes(store).readMedia("2026-09-08");
    expect(media[0]?.habit).toBe("h_ab-cd_12");
  });

  it("不支持的 MIME 与超大文件被拒绝", async () => {
    await expect(
      saveHabitPhoto(store, {
        date: "2026-09-08",
        habit: "h_sport001",
        mime: "application/pdf",
        data: PNG,
      })
    ).rejects.toThrow("不支持的图片类型");
    await expect(
      saveHabitPhoto(store, {
        date: "2026-09-08",
        habit: "h_sport001",
        mime: "image/png",
        data: new Uint8Array(11 * 1024 * 1024),
      })
    ).rejects.toThrow("上限");
  });
});
