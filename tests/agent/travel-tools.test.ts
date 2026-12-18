import { expect, it, beforeEach, afterEach } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { runAgentTool } from "@/lib/agent/tools";
import { VaultStore } from "@/lib/vault/store";
import { readTravel } from "@/lib/travel/store";

let vaultDir: string;
let dataDir: string;
let store: VaultStore;

beforeEach(async () => {
  vaultDir = await mkdtemp(path.join(tmpdir(), "travel-tools-vault-"));
  dataDir = await mkdtemp(path.join(tmpdir(), "travel-tools-data-"));
  process.env.VAULT_PATH = vaultDir;
  process.env.DATABASE_PATH = path.join(dataDir, "index.db");
  process.env.APP_DB_PATH = path.join(dataDir, "app.db");
  store = new VaultStore(vaultDir);
});

afterEach(async () => {
  delete process.env.VAULT_PATH;
  delete process.env.DATABASE_PATH;
  delete process.env.APP_DB_PATH;
  await rm(vaultDir, { recursive: true, force: true });
  await rm(dataDir, { recursive: true, force: true });
});

it("唯一命中的地区直接点亮足迹", async () => {
  const result = await runAgentTool("add_travel_visit", {
    region: "浙江",
    date: "2026-08-01",
    note: "西湖边发呆",
  });
  expect(result).toMatchObject({ ok: true, regionId: "CHN-1820", date: "2026-08-01" });
  const state = await readTravel(store);
  expect(state.visits).toHaveLength(1);
  expect(state.visits[0]).toMatchObject({ regionId: "CHN-1820", note: "西湖边发呆" });
});

it("regionId 原样可用;无匹配地区不写入", async () => {
  await runAgentTool("add_travel_visit", { region: "USA-3521" });
  const noHit = (await runAgentTool("add_travel_visit", { region: "火星" })) as {
    ok: boolean;
    matches: unknown[];
  };
  expect(noHit.ok).toBe(false);
  expect(noHit.matches).toHaveLength(0);
  const state = await readTravel(store);
  expect(state.visits).toHaveLength(1);
  expect(state.visits[0].regionId).toBe("USA-3521");
});

it("query_travel 返回统计、近期足迹与待确认候选", async () => {
  await runAgentTool("add_travel_visit", { region: "浙江", date: "2026-08-01", note: "西湖" });
  await runAgentTool("add_travel_visit", { region: "CHN-1816", date: "2024-01-01" });
  const result = (await runAgentTool("query_travel", {})) as {
    regions: number;
    countries: number;
    latest: { region: string; date: string };
    recentVisits: { region: string; date: string }[];
    pendingCandidates: unknown[];
  };
  expect(result.regions).toBe(2);
  expect(result.countries).toBe(1);
  expect(result.latest).toEqual({ region: "浙江省", date: "2026-08-01" });
  expect(result.recentVisits[0]).toMatchObject({ region: "浙江省" });
  expect(result.pendingCandidates).toEqual([]);
});

it("多次到访的地区必须指明 date 才能撤销", async () => {
  await runAgentTool("add_travel_visit", { region: "浙江", date: "2026-08-01", note: "第一次" });
  await runAgentTool("add_travel_visit", { region: "浙江", date: "2024-01-01", note: "第二次" });
  const ambiguous = (await runAgentTool("remove_travel_visit", { region: "浙江" })) as {
    ok: boolean;
    visits: { date: string }[];
  };
  expect(ambiguous.ok).toBe(false);
  expect(ambiguous.visits).toHaveLength(2);
  expect((await readTravel(store)).visits).toHaveLength(2);
  const removed = await runAgentTool("remove_travel_visit", { region: "浙江", date: "2024-01-01" });
  expect(removed).toMatchObject({ ok: true, date: "2024-01-01" });
  const left = (await readTravel(store)).visits;
  expect(left).toHaveLength(1);
  expect(left[0]).toMatchObject({ date: "2026-08-01", note: "第一次" });
});

it("单次到访的地区不带 date 直接撤;没有足迹时报 ok:false", async () => {
  await runAgentTool("add_travel_visit", { region: "浙江", date: "2026-08-01" });
  expect(await runAgentTool("remove_travel_visit", { region: "浙江" })).toMatchObject({ ok: true });
  expect((await readTravel(store)).visits).toHaveLength(0);
  expect(await runAgentTool("remove_travel_visit", { region: "浙江" })).toMatchObject({ ok: false });
});

it("非法日期被拒绝,不产生写入", async () => {
  await expect(
    runAgentTool("add_travel_visit", { region: "浙江", date: "08/01" }),
  ).rejects.toThrow(/date/);
  expect((await readTravel(store)).visits).toHaveLength(0);
});
