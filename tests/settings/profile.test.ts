import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  getProfileValue,
  setProfileValue,
  resolveDisplayName,
} from "@/lib/settings/profile";

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "profile-test-"));
});

afterEach(async () => {
  delete process.env.USER_NAME;
  await rm(dir, { recursive: true, force: true });
});

function db() {
  return path.join(dir, "app.db");
}

describe("profile store", () => {
  it("未写入时返回 null", () => {
    expect(getProfileValue(db(), "displayName")).toBeNull();
  });

  it("set/get 往返,空字符串等同删除", () => {
    setProfileValue(db(), "displayName", "Molly");
    expect(getProfileValue(db(), "displayName")).toBe("Molly");
    setProfileValue(db(), "displayName", "");
    expect(getProfileValue(db(), "displayName")).toBeNull();
  });
});

describe("resolveDisplayName", () => {
  it("DB 优先于 env", () => {
    process.env.USER_NAME = "EnvName";
    setProfileValue(db(), "displayName", "DbName");
    expect(resolveDisplayName(db())).toBe("DbName");
  });

  it("DB 为空时回落 env,两者皆空返回 null", () => {
    process.env.USER_NAME = "EnvName";
    expect(resolveDisplayName(db())).toBe("EnvName");
    delete process.env.USER_NAME;
    expect(resolveDisplayName(db())).toBeNull();
  });

  it("dbPath 为 null 时只用 env", () => {
    expect(resolveDisplayName(null)).toBeNull();
    process.env.USER_NAME = "EnvName";
    expect(resolveDisplayName(null)).toBe("EnvName");
  });
});
