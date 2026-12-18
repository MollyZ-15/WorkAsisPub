import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { VaultStore } from "@/lib/vault/store";
import { DailyNotes } from "@/lib/vault/daily";

const { scheduleExtraction } = vi.hoisted(() => ({
  scheduleExtraction: vi.fn(),
}));
vi.mock("@/lib/achievements/trigger", () => ({ scheduleExtraction }));

const TODAY = "2026-10-27";

let vaultDir: string;

beforeEach(async () => {
  vaultDir = await mkdtemp(path.join(tmpdir(), "achtrig-vault-"));
  scheduleExtraction.mockReset();
});

afterEach(async () => {
  await rm(vaultDir, { recursive: true, force: true });
});

describe("小记写入触发成就提取", () => {
  it("appendNote 后异步触发 scheduleExtraction(当天日期)", async () => {
    await new DailyNotes(new VaultStore(vaultDir)).appendNote(TODAY, "跑完 5 公里");
    await vi.waitFor(() => expect(scheduleExtraction).toHaveBeenCalledWith(TODAY));
  });

  it("replaceNotes 后异步触发", async () => {
    const daily = new DailyNotes(new VaultStore(vaultDir));
    await daily.appendNote(TODAY, "第一版");
    await vi.waitFor(() => expect(scheduleExtraction).toHaveBeenCalledTimes(1));
    await daily.replaceNotes(TODAY, "第一版\n补充:还游了泳", "第一版");
    await vi.waitFor(() => expect(scheduleExtraction).toHaveBeenCalledTimes(2));
  });

  it("触发抛错不影响写入结果", async () => {
    scheduleExtraction.mockImplementation(() => {
      throw new Error("boom");
    });
    const daily = new DailyNotes(new VaultStore(vaultDir));
    await expect(daily.appendNote(TODAY, "照常写入")).resolves.toBeUndefined();
    const { notes } = await daily.readDay(TODAY);
    expect(notes).toContain("照常写入");
  });
});

describe("scheduleExtraction 本体", () => {
  it("env 未配置时静默返回,不抛出", async () => {
    vi.doUnmock("@/lib/achievements/trigger");
    const { scheduleExtraction: real } = await import("@/lib/achievements/trigger");
    const saved = process.env.APP_DB_PATH;
    delete process.env.APP_DB_PATH;
    delete process.env.DATABASE_PATH;
    try {
      expect(() => real(TODAY)).not.toThrow();
      await new Promise((r) => setTimeout(r, 20)); // 等异步部分跑完,不应有 unhandled rejection
    } finally {
      if (saved !== undefined) process.env.APP_DB_PATH = saved;
    }
  });
});
