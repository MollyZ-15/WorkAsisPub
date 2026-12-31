import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdtemp, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import dayjs from "dayjs";
import { VaultStore } from "@/lib/vault/store";
import { DailyNotes } from "@/lib/vault/daily";
import { POST as scanPOST } from "@/app/api/achievements/pending/scan/route";
import { readStreamEvents } from "@/lib/agent/stream-events";
import { listPending } from "@/lib/achievements/pending";

// AI 网关 mock:按调用次数生成不同标题,可切到抛错模式。
let failMode = false;
let calls = 0;
vi.mock("@/lib/agent/gateway", () => ({
  getGateway: () => ({
    registerTools() {},
    async *chat() {
      if (failMode) throw new Error("AI 不可达");
      calls++;
      yield JSON.stringify([{ title: `成就${calls}`, note: "n" }]);
    },
  }),
}));

let vaultDir: string;
let dataDir: string;

beforeEach(async () => {
  vaultDir = await mkdtemp(path.join(tmpdir(), "achs-vault-"));
  dataDir = await mkdtemp(path.join(tmpdir(), "achs-data-"));
  process.env.VAULT_PATH = vaultDir;
  process.env.DATABASE_PATH = path.join(dataDir, "index.db");
  process.env.APP_DB_PATH = path.join(dataDir, "app.db");
  await mkdir(path.join(vaultDir, "Personal"), { recursive: true });
  // tests/setup.ts 全局默认 ACHIEVEMENT_AUTO=off;本文件测的就是补扫,显式打开。
  process.env.ACHIEVEMENT_AUTO = "on";
  failMode = false;
  calls = 0;
});

afterEach(async () => {
  delete process.env.VAULT_PATH;
  delete process.env.DATABASE_PATH;
  delete process.env.APP_DB_PATH;
  delete process.env.ACHIEVEMENT_AUTO;
  await rm(vaultDir, { recursive: true, force: true });
  await rm(dataDir, { recursive: true, force: true });
});

function scanReq(body?: unknown): Request {
  return new Request("http://test/api/achievements/pending/scan", {
    method: "POST",
    headers: { "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

async function noteOn(daysAgo: number, text: string): Promise<void> {
  const saved = process.env.ACHIEVEMENT_AUTO;
  // 屏蔽 DailyNotes 的异步提取钩子(Task 2):它走真实动态 import,
  // 与扫描路由并发会产生竞态(抢写 hash、多调一次 mock 网关)。
  process.env.ACHIEVEMENT_AUTO = "off";
  try {
    const date = dayjs().subtract(daysAgo, "day").format("YYYY-MM-DD");
    await new DailyNotes(new VaultStore(vaultDir)).appendNote(date, text);
    // 钩子是 fire-and-forget,等它跑完(此时因 off 是 no-op)再恢复 env。
    await new Promise((r) => setTimeout(r, 20));
  } finally {
    if (saved === undefined) delete process.env.ACHIEVEMENT_AUTO;
    else process.env.ACHIEVEMENT_AUTO = saved;
  }
}

describe("POST /api/achievements/pending/scan", () => {
  it("days 非正整数 → 400", async () => {
    for (const days of [0, -3, 1.5, "7"]) {
      const res = await scanPOST(scanReq({ days }));
      expect(res.status).toBe(400);
    }
  });

  it("默认 30 天:有小记的日子被提取,返回计数", async () => {
    await noteOn(0, "今天跑完 5 公里");
    await noteOn(5, "上周读完一本书");
    const res = await scanPOST(scanReq());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ scanned: 2, added: 2, failed: 0 });
    expect(listPending(process.env.APP_DB_PATH!, "all")).toHaveLength(2);
  });

  it("hash 未变的日子重复扫描不调 AI", async () => {
    await noteOn(1, "跑完 5 公里");
    await scanPOST(scanReq());
    expect(calls).toBe(1);
    expect(await (await scanPOST(scanReq())).json()).toEqual({ scanned: 0, added: 0, failed: 0 });
    expect(calls).toBe(1);
  });

  it("单日失败不中断,计入 failed;重试可恢复", async () => {
    await noteOn(1, "跑完 5 公里");
    failMode = true;
    expect(await (await scanPOST(scanReq())).json()).toEqual({ scanned: 0, added: 0, failed: 1 });
    failMode = false;
    expect(await (await scanPOST(scanReq())).json()).toEqual({ scanned: 1, added: 1, failed: 0 });
  });

  it("days 超上限按 90 截断:90 天前的小记不被扫", async () => {
    await noteOn(100, "很久以前的事");
    expect(await (await scanPOST(scanReq({ days: 200 }))).json()).toEqual({ scanned: 0, added: 0, failed: 0 });
  });

  it("ACHIEVEMENT_AUTO=off:有小记也不扫", async () => {
    process.env.ACHIEVEMENT_AUTO = "off";
    await noteOn(0, "跑完 5 公里");
    expect(await (await scanPOST(scanReq())).json()).toEqual({ scanned: 0, added: 0, failed: 0 });
  });
});


it("achievement scan streams per-day states and only a validated terminal result", async () => {
  await noteOn(0, "合成测试小记");
  const response = await scanPOST(new Request("http://test/api/achievements/pending/scan", {
    method: "POST",
    headers: { "content-type": "application/json", accept: "text/event-stream" },
    body: JSON.stringify({days:2}),
  }));
  const events: unknown[] = [];
  const terminal = await readStreamEvents(response, event => events.push(event));
  expect(terminal).toEqual({type:"terminal",status:"success",result:{scanned:1,added:1,failed:0}});
  expect(events).toEqual([
    expect.objectContaining({type:"progress",progress:expect.objectContaining({status:"running",completed:0})}),
    expect.objectContaining({type:"progress",progress:expect.objectContaining({status:"processed",completed:1,added:1})}),
    expect.objectContaining({type:"progress",progress:expect.objectContaining({status:"running",completed:1})}),
    expect.objectContaining({type:"progress",progress:expect.objectContaining({status:"skipped",completed:2})}),
    terminal,
  ]);
  expect(JSON.stringify(events)).not.toContain("合成测试小记");
});
