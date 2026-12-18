import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { POST as addAchievement } from "@/app/api/achievements/route";
import { fingerprintFor } from "@/lib/achievements/extract";
import { addCandidate, fingerprintSeen } from "@/lib/achievements/pending";

let vaultDir: string;
let dataDir: string;

beforeEach(async () => {
  vaultDir = await mkdtemp(path.join(tmpdir(), "achm-vault-"));
  dataDir = await mkdtemp(path.join(tmpdir(), "achm-data-"));
  process.env.VAULT_PATH = vaultDir;
  process.env.DATABASE_PATH = path.join(dataDir, "index.db");
  process.env.APP_DB_PATH = path.join(dataDir, "app.db");
  await mkdir(path.join(vaultDir, "Personal"), { recursive: true });
});

afterEach(async () => {
  delete process.env.VAULT_PATH;
  delete process.env.DATABASE_PATH;
  delete process.env.APP_DB_PATH;
  await rm(vaultDir, { recursive: true, force: true });
  await rm(dataDir, { recursive: true, force: true });
});

describe("手动添加成就登记 fingerprint", () => {
  it("手动上墙后,同标题 AI 候选不再入队", async () => {
    const res = await addAchievement(
      new Request("http://test/api/achievements", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ title: "跑完5公里", date: "2026-10-27" }),
      }),
    );
    expect(res.status).toBe(200);
    const db = process.env.APP_DB_PATH!;
    expect(fingerprintSeen(db, fingerprintFor("ai", "跑完5公里"))).toBe(true);
    expect(
      addCandidate(db, {
        kind: "ai",
        title: "跑完 5 公里",   // 规范化后同 fingerprint
        date: "2026-10-27",
        note: "",
        source: "",
        fingerprint: fingerprintFor("ai", "跑完 5 公里"),
      }),
    ).toBeNull();
  });
});
