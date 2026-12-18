import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, mkdir, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { VaultStore } from "@/lib/vault/store";
import { DailyNotes } from "../vault/fact-fixture";
import { listAchievements } from "@/lib/achievements/achievements";
import { getCandidate, listPending } from "@/lib/achievements/pending";
import {
  confirmCandidate,
  dismissCandidate,
  extractFromNotes,
  fingerprintFor,
  parseAiExtracted,
} from "@/lib/achievements/extract";
import type { AgentGateway } from "@/lib/agent/gateway";
import { GET as pendingGET } from "@/app/api/achievements/pending/route";
import { POST as confirmPOST } from "@/app/api/achievements/pending/confirm/route";
import { POST as dismissPOST } from "@/app/api/achievements/pending/dismiss/route";

let vaultDir: string;
let dataDir: string;

const TODAY = "2026-09-09";

/** 返回固定文本的 stub 网关(替代 mock,可控输出 JSON)。 */
function stubGateway(reply: string): AgentGateway {
  return {
    registerTools() {},
    async *chat() {
      yield reply;
    },
  };
}

beforeEach(async () => {
  vaultDir = await mkdtemp(path.join(tmpdir(), "ach-vault-"));
  dataDir = await mkdtemp(path.join(tmpdir(), "ach-data-"));
  process.env.VAULT_PATH = vaultDir;
  process.env.DATABASE_PATH = path.join(dataDir, "index.db");
  process.env.APP_DB_PATH = path.join(dataDir, "app.db");
  await mkdir(path.join(vaultDir, "Personal"), { recursive: true });
});

afterEach(async () => {
  delete process.env.VAULT_PATH;
  delete process.env.DATABASE_PATH;
  delete process.env.APP_DB_PATH;
  delete process.env.ACHIEVEMENT_AUTO;
  await rm(vaultDir, { recursive: true, force: true });
  await rm(dataDir, { recursive: true, force: true });
});

function store() {
  return new VaultStore(vaultDir);
}
function appDb() {
  return path.join(dataDir, "app.db");
}

describe("parseAiExtracted", () => {
  it("宽容解析 JSON 数组;坏输入返回 []", () => {
    expect(
      parseAiExtracted(
        '分析如下:[{"title":"跑完5公里","note":"坚持晨跑","habit":"跑步"}] 以上'
      )
    ).toEqual([{ title: "跑完5公里", note: "坚持晨跑", habit: "跑步" }]);
    expect(parseAiExtracted("没有成就")).toEqual([]);
    expect(parseAiExtracted("[{broken")).toEqual([]);
    expect(parseAiExtracted('[{"note":"缺标题"}]')).toEqual([]);
  });
});

describe("AI 提取", () => {
  it("小记中的成就事件进待确认队列(带 AI 注解和来源)", async () => {
    const daily = new DailyNotes(store());
    await daily.appendNote(TODAY, "今天第一次跑完 5 公里,膝盖还行");
    const gw = stubGateway(
      '[{"title":"第一次跑完5公里","note":"从零到五公里的突破","habit":"跑步"}]'
    );
    const out = await extractFromNotes(store(), appDb(), TODAY, gw);
    expect(out).toHaveLength(1);
    expect(out[0].kind).toBe("ai");
    expect(out[0].note).toContain("突破");
    expect(out[0].source).toContain("5 公里");
    expect(out[0].habit).toBe("跑步");
    // 未确认不写 vault
    expect((await listAchievements(store())).achievements).toHaveLength(0);
  });

  it("小记为空或 AI 无有效输出时不产生候选", async () => {
    expect(await extractFromNotes(store(), appDb(), TODAY, stubGateway("[]"))).toEqual([]);
    const daily = new DailyNotes(store());
    await daily.appendNote(TODAY, "平常的一天");
    expect(
      await extractFromNotes(store(), appDb(), TODAY, stubGateway("mock 回复:没有"))
    ).toEqual([]);
  });
});

describe("上墙 / 忽略", () => {
  it("AI confirmations persist the associated goal and mark confirmed", async () => {
    await new DailyNotes(store()).appendNote(TODAY, "Finished");
    const [cand] = await extractFromNotes(store(), appDb(), TODAY, stubGateway('[{"title":"Finished 100%","goal":"早起两次"}]'));
    await confirmCandidate(store(), appDb(), cand.id);
    expect(getCandidate(appDb(), cand.id)?.status).toBe("confirmed");
    const { achievements } = await listAchievements(store());
    expect(achievements).toHaveLength(1);
    expect(achievements[0].type).toBe("ai");
    expect(achievements[0].goal).toBe("早起两次");
    const raw = await readFile(
      path.join(vaultDir, achievements[0].rel),
      "utf8"
    );
    expect(raw).toContain("100%");
  });

  it("上墙时可改写标题和小记,落 vault 用改后文案", async () => {
    await new DailyNotes(store()).appendNote(TODAY, "跑完了 5 公里");
    const gw = stubGateway('[{"title":"跑完5公里","note":"不错"}]');
    const [cand] = await extractFromNotes(store(), appDb(), TODAY, gw);
    await confirmCandidate(store(), appDb(), cand.id, undefined, {
      title: "第一次跑完 5 公里",
      note: "膝盖还行,下次冲 6 公里",
    });
    expect(getCandidate(appDb(), cand.id)?.status).toBe("confirmed");
    const { achievements } = await listAchievements(store());
    expect(achievements).toHaveLength(1);
    expect(achievements[0].title).toBe("第一次跑完 5 公里");
    expect(achievements[0].note).toBe("膝盖还行,下次冲 6 公里");
  });

  it("忽略丢弃候选,同类(同 fingerprint)不再提议", async () => {
    const daily = new DailyNotes(store());
    await daily.appendNote(TODAY, "跑完了 5 公里");
    const gw = stubGateway('[{"title":"跑完5公里","note":"不错"}]');
    const [cand] = await extractFromNotes(store(), appDb(), TODAY, gw);
    dismissCandidate(appDb(), cand.id);
    expect(getCandidate(appDb(), cand.id)?.status).toBe("dismissed");
    expect(listPending(appDb())).toEqual([]);
    // 同类不再提议
    expect(await extractFromNotes(store(), appDb(), TODAY, gw)).toEqual([]);
    // 未上墙,vault 无文件
    expect((await listAchievements(store())).achievements).toHaveLength(0);
  });

  it("重复处理同一候选报错", async () => {
    const daily = new DailyNotes(store());
    await daily.appendNote(TODAY, "跑完了 5 公里");
    const gw = stubGateway('[{"title":"跑完5公里","note":"不错"}]');
    const [cand] = await extractFromNotes(store(), appDb(), TODAY, gw);
    dismissCandidate(appDb(), cand.id);
    expect(() => dismissCandidate(appDb(), cand.id)).toThrow();
  });
});

describe("API", () => {
  it("GET 队列 → confirm 上墙 → dismiss 忽略 全链路", async () => {
    await new DailyNotes(store()).appendNote(TODAY, "Finished");
    await extractFromNotes(store(), appDb(), TODAY, stubGateway('[{"title":"Finished"}]'));
    const res = await pendingGET(new Request("http://test/api/achievements/pending"));
    expect(res.status).toBe(200);
    const { items } = (await res.json()) as {
      items: Array<{ id: string; kind: string; title: string }>;
    };
    expect(items).toHaveLength(1);
    expect(items[0].kind).toBe("ai");

    const conf = await confirmPOST(
      new Request("http://test/api/achievements/pending/confirm", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: items[0].id }),
      })
    );
    expect(conf.status).toBe(200);
    expect(((await conf.json()) as { items: unknown[] }).items).toEqual([]);
    expect((await listAchievements(store())).achievements).toHaveLength(1);

    // 再来一条然后忽略
    const daily = new DailyNotes(store());
    await daily.appendNote(TODAY, "读完了一本书");
    await extractFromNotes(
      store(),
      appDb(),
      TODAY,
      stubGateway('[{"title":"读完一本书","note":"坚持阅读"}]')
    );
    const pending = listPending(appDb());
    expect(pending).toHaveLength(1);
    const dis = await dismissPOST(
      new Request("http://test/api/achievements/pending/dismiss", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: pending[0].id }),
      })
    );
    expect(dis.status).toBe(200);
    expect(listPending(appDb())).toEqual([]);
  });

  it("confirm 接受改写后的标题/小记;空标题 400", async () => {
    await new DailyNotes(store()).appendNote(TODAY, "Finished");
    await extractFromNotes(
      store(),
      appDb(),
      TODAY,
      stubGateway('[{"title":"Finished"}]')
    );
    const [item] = listPending(appDb());
    const bad = await confirmPOST(
      new Request("http://test/api/achievements/pending/confirm", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: item.id, title: "   " }),
      })
    );
    expect(bad.status).toBe(400);
    expect(getCandidate(appDb(), item.id)?.status).toBe("pending");
    const ok = await confirmPOST(
      new Request("http://test/api/achievements/pending/confirm", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: item.id, title: "改后标题", note: "改后小记" }),
      })
    );
    expect(ok.status).toBe(200);
    const { achievements } = await listAchievements(store());
    expect(achievements).toHaveLength(1);
    expect(achievements[0].title).toBe("改后标题");
    expect(achievements[0].note).toBe("改后小记");
  });

  it("非法请求:缺 id 400;未知 id 404", async () => {
    const noId = await confirmPOST(
      new Request("http://test/api/achievements/pending/confirm", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      })
    );
    expect(noId.status).toBe(400);
    const unknown = await dismissPOST(
      new Request("http://test/api/achievements/pending/dismiss", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: "ai:nope:nope" }),
      })
    );
    expect(unknown.status).toBe(404);
  });
});

describe("fingerprint", () => {
  it("规范化:空白/标点/大小写不敏感", () => {
    expect(fingerprintFor("ai", "跑完 5 公里!")).toBe(
      fingerprintFor("ai", "跑完5公里")
    );
    expect(fingerprintFor("goal", "x", "早起两次")).toBe("goal:早起两次");
  });
});
