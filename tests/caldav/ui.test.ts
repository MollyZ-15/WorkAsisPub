import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { listIntegrations } from "@/lib/settings/integrations";
import { setCredential } from "@/lib/settings/credentials";
import { saveCaldavState } from "@/lib/caldav/mapping";
import { dialogStep } from "@/components/settings/CaldavCard";

let dir: string;
let dbPath: string;

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "caldav-ui-"));
  dbPath = path.join(dir, "app.db");
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const card = () => listIntegrations(dbPath).find((c) => c.source === "calendar")!;

describe("设置页苹果日历卡片状态映射", () => {
  it("未配置 → unconfigured,名称为苹果日历", () => {
    expect(card().name).toBe("苹果日历");
    expect(card().state).toBe("unconfigured");
    expect(card().configured).toBe(false);
  });

  it("已存凭据但未检测 → pending(待勾选)", () => {
    setCredential(dbPath, "calendar", { username: "me@example.com", appPassword: "abcd-efgh" });
    expect(card().state).toBe("pending");
  });

  it("已勾选未首同步 → idle;同步成功 → ok", () => {
    setCredential(dbPath, "calendar", { username: "me@example.com", appPassword: "abcd-efgh" });
    const synced = {
      collections: [{ url: "https://x/1/", displayName: "日历", kind: "event" as const, ctag: null, syncToken: null }],
      selectedCollections: ["https://x/1/"],
    };
    saveCaldavState(dbPath, synced);
    expect(card().state).toBe("idle");
    saveCaldavState(dbPath, { ...synced, lastSuccessAt: "2026-09-11T04:00:00.000Z" });
    expect(card().state).toBe("ok");
    expect(card().lastSyncAt).toBe("2026-09-11T04:00:00.000Z");
  });

  it("失败 → error;暂停(无失败) → paused", () => {
    setCredential(dbPath, "calendar", { username: "me@example.com", appPassword: "abcd-efgh" });
    saveCaldavState(dbPath, { failure: "network", message: "网络失败" });
    expect(card().state).toBe("error");
    saveCaldavState(dbPath, { paused: true });
    expect(card().state).toBe("paused");
  });

  it("hints 只含掩码账号,不出现完整密码", () => {
    setCredential(dbPath, "calendar", { username: "myname@example.com", appPassword: "abcd-efgh-ijkl-mnop" });
    const raw = JSON.stringify(card());
    expect(raw).not.toContain("abcd-efgh-ijkl-mnop");
    expect(raw).not.toContain("myname@example.com");
    expect(card().hints.username).toBeTruthy();
  });
});

describe("弹窗步骤", () => {
  it("未配置从凭据表单开始;已有凭据直接进入检测/勾选步", () => {
    expect(dialogStep({ configured: false })).toBe("credentials");
    expect(dialogStep({ configured: true })).toBe("collections");
  });
});
