import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { VaultStore } from "@/lib/vault/store";
import { DailyNotes } from "../vault/fact-fixture";
import { rebuildIndex } from "@/lib/stats/habits";
import { appendMessage, listMessages, unreadCount } from "@/lib/agent/store";
import {
  daySummary,
  hasAnyData,
  maybeDailyOpener,
  openerDue,
} from "@/lib/agent/opener";
import type { AgentGateway } from "@/lib/agent/gateway";
import { GET as unreadGET } from "@/app/api/chat/unread/route";

let vaultDir: string;
let dataDir: string;

const TODAY = "2026-09-09";
const HABIT_SPORT = "h_yundong1"; // 运动

function stubGateway(reply: string): AgentGateway {
  return {
    registerTools() {},
    async *chat() {
      yield reply;
    },
  };
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-09-09T20:00:00"));
  vaultDir = await mkdtemp(path.join(tmpdir(), "rem-vault-"));
  dataDir = await mkdtemp(path.join(tmpdir(), "rem-data-"));
  process.env.VAULT_PATH = vaultDir;
  process.env.DATABASE_PATH = path.join(dataDir, "index.db");
  process.env.APP_DB_PATH = path.join(dataDir, "app.db");
  await mkdir(path.join(vaultDir, "Personal"), { recursive: true });
  await writeFile(
    path.join(vaultDir, "Personal/habits.json"),
    JSON.stringify({ habits: [{ id: HABIT_SPORT, name: "运动", freq: "daily" }] })
  );
});

afterEach(async () => {
  vi.useRealTimers();
  delete process.env.VAULT_PATH;
  delete process.env.DATABASE_PATH;
  delete process.env.APP_DB_PATH;
  delete process.env.REMINDER_AUTO;
  delete process.env.REMINDER_OPENER_TIME;
  await rm(vaultDir, { recursive: true, force: true });
  await rm(dataDir, { recursive: true, force: true });
});

function store() {
  return new VaultStore(vaultDir);
}
function indexDb() {
  return path.join(dataDir, "index.db");
}
function appDb() {
  return path.join(dataDir, "app.db");
}

async function seedActivity() {
  const daily = new DailyNotes(store());
  await daily.checkHabit(TODAY, HABIT_SPORT, true);
  await daily.appendNote(TODAY, "今天状态不错");
  await rebuildIndex(store(), indexDb());
}

describe("openerDue", () => {
  it("19:00 后到期;时间未到/已生成/关闭时不到期", () => {
    const evening = new Date("2026-09-09T20:00:00");
    expect(openerDue(appDb(), TODAY, evening)).toBe(true);
    expect(openerDue(appDb(), TODAY, new Date("2026-09-09T10:00:00"))).toBe(
      false
    );
    process.env.REMINDER_AUTO = "off";
    expect(openerDue(appDb(), TODAY, evening)).toBe(false);
  });

  it("REMINDER_OPENER_TIME 可配", () => {
    process.env.REMINDER_OPENER_TIME = "21:30";
    expect(openerDue(appDb(), TODAY, new Date("2026-09-09T20:00:00"))).toBe(
      false
    );
    expect(openerDue(appDb(), TODAY, new Date("2026-09-09T21:45:00"))).toBe(
      true
    );
  });
});

describe("数据少不打扰", () => {
  it("无打卡无小记 → hasAnyData false,不生成消息", async () => {
    const s = await daySummary(store(), indexDb(), TODAY);
    expect(hasAnyData(s)).toBe(false);
    const made = await maybeDailyOpener(
      store(),
      indexDb(),
      appDb(),
      TODAY,
      new Date("2026-09-09T20:00:00"),
      stubGateway("今晚的开场白")
    );
    expect(made).toBe(false);
    expect(listMessages(appDb(), "default")).toHaveLength(0);
  });

  it("有小记即使没打卡也生成", async () => {
    await new DailyNotes(store()).appendNote(TODAY, "只写了一句");
    const made = await maybeDailyOpener(
      store(),
      indexDb(),
      appDb(),
      TODAY,
      new Date("2026-09-09T20:00:00"),
      stubGateway("今天留了句话,挺好")
    );
    expect(made).toBe(true);
  });
});

describe("生成开场白", () => {
  it("到点生成未读 assistant 消息;当天不重复", async () => {
    await seedActivity();
    const evening = new Date("2026-09-09T20:00:00");
    const made = await maybeDailyOpener(
      store(),
      indexDb(),
      appDb(),
      TODAY,
      evening,
      stubGateway("运动打卡完成,今天的坚持很亮眼")
    );
    expect(made).toBe(true);
    const msgs = listMessages(appDb(), "default");
    expect(msgs).toHaveLength(1);
    expect(msgs[0].role).toBe("assistant");
    expect(msgs[0].content).toContain("坚持");
    expect(msgs[0].read).toBe(false);
    expect(unreadCount(appDb())).toBe(1);

    // 当天再触发不重复
    expect(
      await maybeDailyOpener(
        store(),
        indexDb(),
        appDb(),
        TODAY,
        new Date("2026-09-09T22:00:00"),
        stubGateway("又一次")
      )
    ).toBe(false);
    expect(listMessages(appDb(), "default")).toHaveLength(1);
  });

  it("AI 后端故障不产生消息也不阻塞", async () => {
    await seedActivity();
    const broken: AgentGateway = {
      registerTools() {},
      // eslint-disable-next-line require-yield
      async *chat() {
        throw new Error("down");
      },
    };
    expect(
      await maybeDailyOpener(
        store(),
        indexDb(),
        appDb(),
        TODAY,
        new Date("2026-09-09T20:00:00"),
        broken
      )
    ).toBe(false);
    expect(listMessages(appDb(), "default")).toHaveLength(0);
  });
});

describe("unread 路由懒触发", () => {
  it("到点且有数据:GET 后未读变 1", async () => {
    process.env.REMINDER_OPENER_TIME = "00:00"; // 任意时刻都到期
    await seedActivity();
    const res = await unreadGET(new Request("http://test/api/chat/unread"));
    expect(res.status).toBe(200);
    expect(((await res.json()) as { unread: number }).unread).toBe(1);
  });

  it("无数据:GET 未读保持 0(不打扰)", async () => {
    process.env.REMINDER_OPENER_TIME = "00:00";
    const res = await unreadGET(new Request("http://test/api/chat/unread"));
    expect(((await res.json()) as { unread: number }).unread).toBe(0);
  });

  it("工作模式既不生成开场白,也不为生活侧会话亮红点", async () => {
    process.env.REMINDER_OPENER_TIME = "00:00";
    await seedActivity();
    appendMessage(appDb(), "life-session", "assistant", "昨天的事", "life");
    const res = await unreadGET(new Request("http://test/api/chat/unread?domain=work"));
    expect(res.status).toBe(200);
    expect(((await res.json()) as { unread: number }).unread).toBe(0);
    // 开场白读的是打卡与小记:用户当晚只在工作区,不该让 AI 拿生活数据说话。
    expect(listMessages(appDb(), "default")).toHaveLength(0);
  });

  it("生活模式未读数不含工作会话,非法 domain 400", async () => {
    appendMessage(appDb(), "work-session", "assistant", "周报写好了", "work");
    const life = await unreadGET(new Request("http://test/api/chat/unread?domain=life"));
    expect(((await life.json()) as { unread: number }).unread).toBe(0);
    const all = await unreadGET(new Request("http://test/api/chat/unread?domain=all"));
    expect(((await all.json()) as { unread: number }).unread).toBe(1);
    expect((await unreadGET(new Request("http://test/api/chat/unread?domain=nope"))).status).toBe(400);
  });
});
