import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  isMode,
  modeFromPathname,
  modeHome,
  parseDomainFilter,
  readDomain,
} from "@/lib/mode";
import { resolveLastMode, setLastMode } from "@/lib/settings/mode";
import { setProfileValue } from "@/lib/settings/profile";

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "mode-test-"));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

function db() {
  return path.join(dir, "app.db");
}

describe("isMode", () => {
  it("只接受 life 与 work", () => {
    expect(isMode("life")).toBe(true);
    expect(isMode("work")).toBe(true);
    expect(isMode("Life")).toBe(false);
    expect(isMode("")).toBe(false);
    expect(isMode(null)).toBe(false);
    expect(isMode(undefined)).toBe(false);
    expect(isMode(1)).toBe(false);
  });
});

describe("modeFromPathname", () => {
  it("工作区前缀判为 work", () => {
    expect(modeFromPathname("/work")).toBe("work");
    expect(modeFromPathname("/work/")).toBe("work");
    expect(modeFromPathname("/work/taskbook")).toBe("work");
    expect(modeFromPathname("/work/settings")).toBe("work");
  });

  it("其余一律 life", () => {
    expect(modeFromPathname("/")).toBe("life");
    expect(modeFromPathname("/taskbook")).toBe("life");
    expect(modeFromPathname("/settings")).toBe("life");
  });

  it("前缀相同的其他路径不误判,如 /workshop", () => {
    expect(modeFromPathname("/workshop")).toBe("life");
    expect(modeFromPathname("/workshop/notes")).toBe("life");
  });
});

describe("modeHome", () => {
  it("各模式的主页", () => {
    expect(modeHome("life")).toBe("/");
    expect(modeHome("work")).toBe("/work");
  });
});


describe("last mode store", () => {
  it("未写入时回落 life", () => {
    expect(resolveLastMode(db())).toBe("life");
  });

  it("set/get 往返", () => {
    setLastMode(db(), "work");
    expect(resolveLastMode(db())).toBe("work");
    setLastMode(db(), "life");
    expect(resolveLastMode(db())).toBe("life");
  });

  it("取值非法时回落 life", () => {
    setProfileValue(db(), "mode", "weekend");
    expect(resolveLastMode(db())).toBe("life");
  });

  it("dbPath 为 null 时回落 life", () => {
    expect(resolveLastMode(null)).toBe("life");
  });
});

describe("归属解析", () => {
  it("readDomain 缺省与非法一律回落 life", () => {
    expect(readDomain("work")).toBe("work");
    expect(readDomain("life")).toBe("life");
    for (const bad of [undefined, null, "", "Life", "both", 1, {}]) {
      expect(readDomain(bad)).toBe("life");
    }
  });

  it("parseDomainFilter 缺省是 life 而不是 all", () => {
    expect(parseDomainFilter(null)).toBe("life");
    expect(parseDomainFilter(undefined)).toBe("life");
    expect(parseDomainFilter("")).toBe("life");
  });

  it("parseDomainFilter 认识 all,其余非法值交回 null", () => {
    expect(parseDomainFilter("all")).toBe("all");
    expect(parseDomainFilter("work")).toBe("work");
    expect(parseDomainFilter("both")).toBeNull();
    expect(parseDomainFilter(1)).toBeNull();
  });
});
