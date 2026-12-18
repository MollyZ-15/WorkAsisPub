import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, mkdir, rm, writeFile, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { VaultStore } from "@/lib/vault/store";
import { dailyRel } from "@/lib/vault/daily";
import { parseFrontmatter } from "@/lib/vault/frontmatter";
import { setCredential } from "@/lib/settings/credentials";
import { readXunjiState, saveXunjiState } from "@/lib/xunji/store";
import { syncXunji } from "@/lib/xunji/service";

const HABIT = "h_sport001";
const NOW = new Date("2026-09-24T12:00:00+08:00");
const TODAY = "2026-09-24";

let vaultDir: string;
let dataDir: string;

beforeEach(async () => {
  vaultDir = await mkdtemp(path.join(tmpdir(), "xunji-svc-vault-"));
  dataDir = await mkdtemp(path.join(tmpdir(), "xunji-svc-data-"));
  process.env.VAULT_PATH = vaultDir;
  process.env.DATABASE_PATH = path.join(dataDir, "index.db");
  await mkdir(path.join(vaultDir, "Personal"), { recursive: true });
  await writeFile(
    path.join(vaultDir, "Personal/habits.json"),
    JSON.stringify({ habits: [{ id: HABIT, name: "运动", freq: "daily" }] })
  );
  delete process.env.XUNJI_API_KEY;
  delete process.env.XUNJI_HABIT_ID;
});

afterEach(async () => {
  delete process.env.VAULT_PATH;
  delete process.env.DATABASE_PATH;
  delete process.env.XUNJI_API_KEY;
  delete process.env.XUNJI_HABIT_ID;
  await rm(vaultDir, { recursive: true, force: true });
  await rm(dataDir, { recursive: true, force: true });
});

const appDb = () => path.join(dataDir, "app.db");
const note = (date: string) =>
  readFile(path.join(vaultDir, dailyRel(date)), "utf8").then(
    raw => (parseFrontmatter(raw).data.habit_notes as Record<string, string>)[HABIT] ?? ""
  );

function configure() {
  setCredential(appDb(), "xunji", { apiKey: "xjllm_test", habitId: HABIT });
}

/** 按 datestr 返回训练的假 fetch;records 键为日期。 */
function fakeFetch(records: Record<string, unknown[]>, calls: string[]) {
  return (async (_url: unknown, init?: RequestInit) => {
    const datestr = JSON.parse(String(init?.body)).datestr as string;
    calls.push(datestr);
    return new Response(JSON.stringify({ res: { trains: records[datestr] ?? [] } }), { status: 200 });
  }) as typeof fetch;
}

const train = { start: 0, end: 45 * 60_000, movements: [{ name: "卧推", sets: [{ weight: 60, reps: 10 }] }] };
const sleep = async () => {};

describe("syncXunji", () => {
  it("未配置 API Key:unconfigured,不发请求", async () => {
    const calls: string[] = [];
    const result = await syncXunji({
      appDb: appDb(), store: new VaultStore(vaultDir), index: path.join(dataDir, "index.db"),
      fetchImpl: fakeFetch({}, calls), now: () => NOW, sleep,
    });
    expect(result.state).toBe("unconfigured");
    expect(calls).toEqual([]);
  });

  it("未绑定习惯:pending,不发请求", async () => {
    setCredential(appDb(), "xunji", { apiKey: "xjllm_test" });
    const calls: string[] = [];
    const result = await syncXunji({
      appDb: appDb(), store: new VaultStore(vaultDir), index: path.join(dataDir, "index.db"),
      fetchImpl: fakeFetch({}, calls), now: () => NOW, sleep,
    });
    expect(result.state).toBe("pending");
    expect(calls).toEqual([]);
  });

  it("正常同步:拉今天+前 2 天,有训练的日子打卡", async () => {
    configure();
    const calls: string[] = [];
    const result = await syncXunji({
      appDb: appDb(), store: new VaultStore(vaultDir), index: path.join(dataDir, "index.db"),
      fetchImpl: fakeFetch({ [TODAY]: [train] }, calls), now: () => NOW, sleep,
    });
    expect(result.state).toBe("ok");
    expect(calls).toEqual(["2026-09-22", "2026-09-23", "2026-09-24"]);
    expect(await note(TODAY)).toBe("力量训练 45 分钟(1 动作·1 组·容量 600kg)");
    const state = readXunjiState(appDb());
    expect(state.lastSyncAt).toBe(NOW.toISOString());
    expect(state.nextAttemptAt).toBe(new Date(NOW.getTime() + 30 * 60_000).toISOString());
    expect(state.authExpired).toBeUndefined();
  });

  it("未到点:skipped,不发请求;force 忽略到点限制", async () => {
    configure();
    saveXunjiState(appDb(), { nextAttemptAt: new Date(NOW.getTime() + 60_000).toISOString() });
    const calls: string[] = [];
    const deps = {
      appDb: appDb(), store: new VaultStore(vaultDir), index: path.join(dataDir, "index.db"),
      fetchImpl: fakeFetch({}, calls), now: () => NOW, sleep,
    };
    expect((await syncXunji(deps)).state).toBe("skipped");
    expect(calls).toEqual([]);
    expect((await syncXunji({ ...deps, force: true })).state).toBe("ok");
    expect(calls).toHaveLength(3);
  });

  it("同步间隔可配:intervalMinutes 覆盖默认 30", async () => {
    setCredential(appDb(), "xunji", { apiKey: "xjllm_test", habitId: HABIT, intervalMinutes: 60 });
    await syncXunji({
      appDb: appDb(), store: new VaultStore(vaultDir), index: path.join(dataDir, "index.db"),
      fetchImpl: fakeFetch({}, []), now: () => NOW, sleep,
    });
    expect(readXunjiState(appDb()).nextAttemptAt).toBe(
      new Date(NOW.getTime() + 60 * 60_000).toISOString()
    );
  });

  it("401:记录 authExpired 与 lastError,下轮再试", async () => {
    configure();
    const unauthorized: typeof fetch = async () => new Response("{}", { status: 401 });
    const result = await syncXunji({
      appDb: appDb(), store: new VaultStore(vaultDir), index: path.join(dataDir, "index.db"),
      fetchImpl: unauthorized, now: () => NOW, sleep,
    });
    expect(result.state).toBe("error");
    const state = readXunjiState(appDb());
    expect(state.authExpired).toBe(true);
    expect(state.lastError).toContain("无效或已过期");
    expect(state.nextAttemptAt).toBe(new Date(NOW.getTime() + 30 * 60_000).toISOString());
  });

  it("env 兜底:XUNJI_API_KEY / XUNJI_HABIT_ID 无 DB 配置也生效", async () => {
    process.env.XUNJI_API_KEY = "xjllm_env";
    process.env.XUNJI_HABIT_ID = HABIT;
    const result = await syncXunji({
      appDb: appDb(), store: new VaultStore(vaultDir), index: path.join(dataDir, "index.db"),
      fetchImpl: fakeFetch({ [TODAY]: [train] }, []), now: () => NOW, sleep,
    });
    expect(result.state).toBe("ok");
    expect(await note(TODAY)).toContain("力量训练");
  });
});
