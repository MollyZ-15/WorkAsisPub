import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  getCredential,
  setCredential,
  clearCredential,
  resolveString,
  resolveNumber,
  isConfigured,
  maskSecret,
} from "@/lib/settings/credentials";

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "settings-test-"));
});

afterEach(async () => {
  delete process.env.TEST_SECRET;
  delete process.env.TEST_LIST;
  delete process.env.TEST_NUM;
  await rm(dir, { recursive: true, force: true });
});

function db() {
  return path.join(dir, "app.db");
}

describe("credential store", () => {
  it("未写入时 getCredential 返回 null", () => {
    expect(getCredential(db(), "weread")).toBeNull();
  });

  it("set/get/clear 往返", () => {
    setCredential(db(), "weread", { cookie: "wr_skey=abc" });
    expect(getCredential(db(), "weread")).toEqual({ cookie: "wr_skey=abc" });
    clearCredential(db(), "weread");
    expect(getCredential(db(), "weread")).toBeNull();
  });

  it("set 覆盖同 source 旧值", () => {
    setCredential(db(), "xunji", { apiKey: "old" });
    setCredential(db(), "xunji", { apiKey: "new" });
    expect(getCredential(db(), "xunji")).toEqual({ apiKey: "new" });
  });

  it("不同 source 互不影响", () => {
    setCredential(db(), "weread", { cookie: "a" });
    setCredential(db(), "xunji", { apiKey: "b" });
    expect(getCredential(db(), "weread")).toEqual({ cookie: "a" });
    expect(getCredential(db(), "xunji")).toEqual({ apiKey: "b" });
  });
});

describe("resolveString(DB > env > fallback)", () => {
  it("DB 有值时优先于 env", () => {
    process.env.TEST_SECRET = "env-value";
    setCredential(db(), "xunji", { apiKey: "db-value" });
    expect(resolveString(db(), "xunji", "apiKey", "TEST_SECRET")).toBe("db-value");
  });

  it("DB 无值时回落 env", () => {
    process.env.TEST_SECRET = "env-value";
    expect(resolveString(db(), "xunji", "apiKey", "TEST_SECRET")).toBe("env-value");
  });

  it("DB 空白字符串视为未配置,回落 env", () => {
    process.env.TEST_SECRET = "env-value";
    setCredential(db(), "xunji", { apiKey: "  " });
    expect(resolveString(db(), "xunji", "apiKey", "TEST_SECRET")).toBe("env-value");
  });

  it("都无值时返回 fallback", () => {
    expect(resolveString(db(), "xunji", "apiKey", "TEST_SECRET", "dft")).toBe("dft");
  });

  it("clear 后回落 env", () => {
    process.env.TEST_SECRET = "env-value";
    setCredential(db(), "xunji", { apiKey: "db-value" });
    clearCredential(db(), "xunji");
    expect(resolveString(db(), "xunji", "apiKey", "TEST_SECRET")).toBe("env-value");
  });
});

describe("resolveNumber / isConfigured", () => {
  it("resolveNumber: DB 数字 > env 数字 > fallback", () => {
    expect(resolveNumber(db(), "xunji", "intervalMinutes", "TEST_NUM", 10000)).toBe(10000);
    process.env.TEST_NUM = "8000";
    expect(resolveNumber(db(), "xunji", "intervalMinutes", "TEST_NUM", 10000)).toBe(8000);
    setCredential(db(), "xunji", { intervalMinutes: 5000 });
    expect(resolveNumber(db(), "xunji", "intervalMinutes", "TEST_NUM", 10000)).toBe(5000);
  });

  it("isConfigured: DB 或 env 任一非空", () => {
    expect(isConfigured(db(), "xunji", "apiKey", "TEST_SECRET")).toBe(false);
    process.env.TEST_SECRET = "x";
    expect(isConfigured(db(), "xunji", "apiKey", "TEST_SECRET")).toBe(true);
    delete process.env.TEST_SECRET;
    setCredential(db(), "xunji", { apiKey: "y" });
    expect(isConfigured(db(), "xunji", "apiKey", "TEST_SECRET")).toBe(true);
  });
});

describe("maskSecret", () => {
  it("长密钥保留首尾", () => {
    expect(maskSecret("sk-1234567890ab")).toBe("sk-…ab");
  });

  it("过短只显示已配置", () => {
    expect(maskSecret("abc")).toBe("已配置");
  });
});
