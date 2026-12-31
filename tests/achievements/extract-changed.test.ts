import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { VaultStore } from "@/lib/vault/store";
import { DailyNotes } from "@/lib/vault/daily";
import { extractDateIfChanged } from "@/lib/achievements/extract";
import { listPending } from "@/lib/achievements/pending";
import type { AgentGateway } from "@/lib/agent/gateway";

const TODAY = "2026-10-27";

let vaultDir: string;
let dataDir: string;

function stubGateway(reply: string): AgentGateway {
  return {
    registerTools() {},
    async *chat() {
      yield reply;
    },
  };
}

/** chat 被调用次数可观察的网关。 */
function countingGateway(reply: string): AgentGateway & { calls: number } {
  const gw = {
    calls: 0,
    registerTools() {},
    async *chat() {
      gw.calls++;
      yield reply;
    },
  };
  return gw as AgentGateway & { calls: number };
}

beforeEach(async () => {
  vaultDir = await mkdtemp(path.join(tmpdir(), "achx-vault-"));
  dataDir = await mkdtemp(path.join(tmpdir(), "achx-data-"));
  await mkdir(path.join(vaultDir, "Personal"), { recursive: true });
  // tests/setup.ts 全局默认 ACHIEVEMENT_AUTO=off;本文件测的就是提取,显式打开。
  process.env.ACHIEVEMENT_AUTO = "on";
});

afterEach(async () => {
  delete process.env.ACHIEVEMENT_AUTO;
  await rm(vaultDir, { recursive: true, force: true });
  await rm(dataDir, { recursive: true, force: true });
});

const store = () => new VaultStore(vaultDir);
const appDb = () => path.join(dataDir, "app.db");

describe("extractDateIfChanged", () => {
  it("小记为空:跳过,不写 hash", async () => {
    const gw = countingGateway("[]");
    expect(await extractDateIfChanged(store(), appDb(), TODAY, gw)).toEqual({ kind: "empty" });
    expect(gw.calls).toBe(0);
    // 之后补了小记,必须能正常提取(若空也写 hash,这里会被误判 unchanged)
    await new DailyNotes(store()).appendNote(TODAY, "第一次跑完 5 公里");
    const out = await extractDateIfChanged(
      store(), appDb(), TODAY, stubGateway('[{"title":"跑完5公里","note":"突破"}]')
    );
    expect(out).toEqual({ kind: "extracted", added: 1 });
  });

  it("首次提取:调 AI、入队、记录 hash;内容未变再触发不调 AI", async () => {
    await new DailyNotes(store()).appendNote(TODAY, "第一次跑完 5 公里");
    const gw = countingGateway('[{"title":"跑完5公里","note":"突破"}]');
    expect(await extractDateIfChanged(store(), appDb(), TODAY, gw)).toEqual({ kind: "extracted", added: 1 });
    expect(listPending(appDb(), "all")).toHaveLength(1);
    expect(gw.calls).toBe(1);
    expect(await extractDateIfChanged(store(), appDb(), TODAY, gw)).toEqual({ kind: "unchanged" });
    expect(gw.calls).toBe(1);
  });

  it("内容变化后重跑;同标题候选靠 fingerprint 去重", async () => {
    const daily = new DailyNotes(store());
    await daily.appendNote(TODAY, "跑完 5 公里");
    const gw = countingGateway('[{"title":"跑完5公里","note":"突破"}]');
    await extractDateIfChanged(store(), appDb(), TODAY, gw);
    // 同一天又补了一句,内容变了
    await daily.appendNote(TODAY, "晚上又游了泳");
    expect(await extractDateIfChanged(store(), appDb(), TODAY, gw)).toEqual({ kind: "extracted", added: 0 });
    expect(gw.calls).toBe(2);
    expect(listPending(appDb(), "all")).toHaveLength(1); // fingerprint 去重,不重复入队
  });

  it("AI 失败:不记 hash,下次触发重试", async () => {
    await new DailyNotes(store()).appendNote(TODAY, "跑完 5 公里");
    const bad: AgentGateway = {
      registerTools() {},
      async *chat() {
        throw new Error("AI 不可达");
      },
    };
    await expect(extractDateIfChanged(store(), appDb(), TODAY, bad)).rejects.toThrow("AI 不可达");
    // 重试成功
    const out = await extractDateIfChanged(
      store(), appDb(), TODAY, stubGateway('[{"title":"跑完5公里","note":"突破"}]')
    );
    expect(out).toEqual({ kind: "extracted", added: 1 });
  });

  it.each(["not json", "[{}]", "[broken]"])("invalid candidate payload is retryable: %s", async reply => {
    const toggle = process.env.ACHIEVEMENT_AUTO;
    process.env.ACHIEVEMENT_AUTO = "off";
    await new DailyNotes(store()).appendNote(TODAY, "合成测试小记");
    await new Promise(resolve => setTimeout(resolve, 20));
    process.env.ACHIEVEMENT_AUTO = toggle;
    const gateway = countingGateway(reply);
    for (let i = 0; i < 2; i++) {
      await expect(extractDateIfChanged(store(), appDb(), TODAY, gateway)).rejects.toThrow("模型未返回有效成就候选");
    }
    expect(gateway.calls).toBe(2);
    expect(listPending(appDb(), "all")).toHaveLength(0);
    const empty = countingGateway("[]");
    expect(await extractDateIfChanged(store(), appDb(), TODAY, empty)).toEqual({kind:"extracted",added:0});
    expect(await extractDateIfChanged(store(), appDb(), TODAY, empty)).toEqual({kind:"unchanged"});
    expect(empty.calls).toBe(1);
  });

  it("ACHIEVEMENT_AUTO=off:有小记也跳过", async () => {
    process.env.ACHIEVEMENT_AUTO = "off";
    await new DailyNotes(store()).appendNote(TODAY, "跑完 5 公里");
    const gw = countingGateway("[]");
    expect(await extractDateIfChanged(store(), appDb(), TODAY, gw)).toEqual({ kind: "off" });
    expect(gw.calls).toBe(0);
  });
});
