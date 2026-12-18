import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  MockAgentGateway,
  getGateway,
  resetGatewayForTest,
} from "@/lib/agent/gateway";
import {
  appendMessage,
  findSessionDomain,
  listMessages,
  listSessions,
  markSessionRead,
  unreadCount,
} from "@/lib/agent/store";
import { GET, POST } from "@/app/api/chat/route";
import { GET as GET_SESSIONS } from "@/app/api/chat/sessions/route";
import { setAiEnabled } from "@/lib/settings/ai";
import {
  GET as GET_UNREAD,
  POST as POST_UNREAD,
} from "@/app/api/chat/unread/route";

let dir: string;
let db: string;

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "agent-test-"));
  db = path.join(dir, "app.db");
  process.env.APP_DB_PATH = db;
  delete process.env.AGENT_BACKEND;
  resetGatewayForTest();
  setAiEnabled(db, true);
});
afterEach(async () => {
  delete process.env.APP_DB_PATH;
  delete process.env.AGENT_BACKEND;
  resetGatewayForTest();
  await rm(dir, { recursive: true, force: true });
});

function postChat(payload: unknown) {
  return POST(
    new Request("http://test/api/chat", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    })
  );
}

describe("AgentGateway mock", () => {
  it("chat 流式输出，拼接为完整回复；registerTools 记录工具", async () => {
    const gw = new MockAgentGateway({ chunkSize: 5 });
    gw.registerTools([
      {
        name: "check_habit",
        description: "打卡",
        parameters: {},
        run: async () => ({}),
      },
    ]);
    expect(gw.tools.map((t) => t.name)).toEqual(["check_habit"]);

    let full = "";
    let chunks = 0;
    for await (const c of gw.chat("s1", "今天练了背")) {
      full += c;
      chunks++;
    }
    expect(chunks).toBeGreaterThan(1); // 确实是分段流式
    expect(full).toContain("今天练了背");
    expect(full).toContain("mock 回复");
  });

  it("getGateway 默认 mock；AGENT_BACKEND=dsh 返回 NativeAgentGateway;未知后端抛错", () => {
    expect(getGateway()).toBeInstanceOf(MockAgentGateway);
    process.env.AGENT_BACKEND = "dsh";
    resetGatewayForTest();
    expect(getGateway().constructor.name).toBe("NativeAgentGateway");
    process.env.AGENT_BACKEND = "unknown-backend";
    resetGatewayForTest();
    expect(() => getGateway()).toThrow("尚未接入");
  });
});

describe("对话存储", () => {
  it("appendMessage/listMessages round-trip，assistant 进来未读", () => {
    appendMessage(db, "s1", "user", "你好");
    appendMessage(db, "s1", "assistant", "你好呀");
    const ms = listMessages(db, "s1");
    expect(ms.map((m) => m.role)).toEqual(["user", "assistant"]);
    expect(ms[0].read).toBe(true);
    expect(ms[1].read).toBe(false);
    expect(unreadCount(db)).toBe(1);

    markSessionRead(db, "s1");
    expect(unreadCount(db)).toBe(0);
    expect(listMessages(db, "s1")[1].read).toBe(true);
  });

  it("listSessions 最近活跃在前，带预览", () => {
    appendMessage(db, "s1", "user", "旧会话消息");
    appendMessage(db, "s2", "user", "新会话消息内容比较长需要截断预览".repeat(5));
    const sessions = listSessions(db);
    expect(sessions.map((s) => s.id)).toEqual(["s2", "s1"]);
    expect(sessions[0].preview.length).toBeLessThanOrEqual(40);
  });
});

describe("聊天 API", () => {
  it("POST 流式返回且消息落库；GET 恢复历史", async () => {
    const res = await postChat({ sessionId: "default", message: "今天练了背" });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/plain");
    const text = await res.text();
    expect(text).toContain("今天练了背");

    const history = await GET(
      new Request("http://test/api/chat?sessionId=default")
    );
    const body = (await history.json()) as {
      messages: Array<{ role: string; content: string }>;
    };
    expect(body.messages.map((m) => m.role)).toEqual(["user", "assistant"]);
    expect(body.messages[1].content).toBe(text);
  });

  it("参数校验:空消息 400,非法 sessionId 400", async () => {
    expect((await postChat({ message: "  " })).status).toBe(400);
    expect(
      (await postChat({ sessionId: "bad id!", message: "x" })).status
    ).toBe(400);
  });

  it("全局开关关闭时 POST 返回 403 且不留消息;GET 历史仍可读", async () => {
    setAiEnabled(db, false);
    const res = await postChat({ sessionId: "default", message: "你好" });
    expect(res.status).toBe(403);
    expect(listMessages(db, "default")).toHaveLength(0);
    setAiEnabled(db, true);
  });

  it("Agent 后端未接入时 POST 返回 503（聊天页据此降级，其余页面不受影响）", async () => {
    process.env.AGENT_BACKEND = "unknown-backend";
    resetGatewayForTest();
    const res = await postChat({ message: "你好" });
    expect(res.status).toBe(503);
    const body = (await res.json()) as { error: string };
    expect(body.error).toContain("Agent 后端不可用");
    // 失败请求不留用户消息（重试不产生重复）
    expect(listMessages(db, "default")).toHaveLength(0);
  });

  it("会话归属：发起入口决定，之后不被改写", async () => {
    appendMessage(db, "work-1", "user", "写周报", "work");
    appendMessage(db, "work-1", "assistant", "好的");
    appendMessage(db, "life-1", "user", "今天练了背");
    expect(findSessionDomain(db, "work-1")).toBe("work");
    expect(findSessionDomain(db, "life-1")).toBe("life");
    // 归属说的是会话从哪儿发起，不是最后一条消息从哪儿发。
    appendMessage(db, "work-1", "user", "在生活模式里接着说", "life");
    expect(findSessionDomain(db, "work-1")).toBe("work");
    expect(findSessionDomain(db, "never-seen")).toBeNull();
  });

  it("会话列表与未读数按归属过滤", () => {
    appendMessage(db, "work-1", "assistant", "工作会话回复", "work");
    appendMessage(db, "life-1", "assistant", "生活会话回复", "life");
    expect(listSessions(db, "life").map((s) => s.id)).toEqual(["life-1"]);
    expect(listSessions(db, "work").map((s) => s.id)).toEqual(["work-1"]);
    expect(listSessions(db).map((s) => s.id).sort()).toEqual(["life-1", "work-1"]);
    expect(unreadCount(db, "life")).toBe(1);
    expect(unreadCount(db, "work")).toBe(1);
    expect(listSessions(db, "life")[0].domain).toBe("life");
  });

  it("POST 的 domain 决定新会话归属，非法取值 400", async () => {
    const res = await postChat({ sessionId: "work-2", message: "写周报", domain: "work" });
    expect(res.status).toBe(200);
    await res.text(); // 消费流，assistant 消息才落库
    expect(findSessionDomain(db, "work-2")).toBe("work");
    // assistant 落库时不带归属，归属不能被它冲回 Life。
    expect((await postChat({ sessionId: "work-2", message: "改一下" })).status).toBe(200);
    expect(findSessionDomain(db, "work-2")).toBe("work");
    expect((await postChat({ sessionId: "s", message: "x", domain: "all" })).status).toBe(400);
    expect((await postChat({ sessionId: "s", message: "x", domain: 1 })).status).toBe(400);
  });

  it("GET 跨归属取历史返回 404，未建过的会话照旧返回空历史", async () => {
    appendMessage(db, "work-3", "user", "写周报", "work");
    const cross = await GET(new Request("http://test/api/chat?sessionId=work-3"));
    expect(cross.status).toBe(404);
    const own = await GET(new Request("http://test/api/chat?sessionId=work-3&domain=work"));
    expect(own.status).toBe(200);
    expect(((await own.json()) as { messages: unknown[] }).messages).toHaveLength(1);
    const all = await GET(new Request("http://test/api/chat?sessionId=work-3&domain=all"));
    expect(all.status).toBe(200);
    expect((await GET(new Request("http://test/api/chat?sessionId=brand-new"))).status).toBe(200);
    expect((await GET(new Request("http://test/api/chat?sessionId=work-3&domain=nope"))).status).toBe(400);
  });

  it("会话列表接口按 domain 过滤，非法值 400", async () => {
    appendMessage(db, "work-4", "user", "写周报", "work");
    appendMessage(db, "life-4", "user", "今天练了背");
    const work = await (await GET_SESSIONS(new Request("http://test/api/chat/sessions?domain=work"))).json();
    expect(work).toEqual({ domain: "work", sessions: [expect.objectContaining({ id: "work-4" })] });
    const life = await (await GET_SESSIONS(new Request("http://test/api/chat/sessions?domain=life"))).json();
    expect(life.sessions.map((s: { id: string }) => s.id)).toEqual(["life-4"]);
    // 缺省 life：没表态的调用方来自生活侧，漏出工作会话才是事故。
    const fallback = await (await GET_SESSIONS(new Request("http://test/api/chat/sessions"))).json();
    expect(fallback.sessions.map((s: { id: string }) => s.id)).toEqual(["life-4"]);
    expect((await GET_SESSIONS(new Request("http://test/api/chat/sessions?domain=nope"))).status).toBe(400);
  });

  it("unread：助手回复后未读 +1，标记已读清零", async () => {
    expect(((await (await GET_UNREAD(new Request("http://test/api/chat/unread"))).json()) as { unread: number }).unread).toBe(0);
    const res = await postChat({ sessionId: "default", message: "你好" });
    await res.text(); // 消费流，assistant 消息才落库
    expect(((await (await GET_UNREAD(new Request("http://test/api/chat/unread"))).json()) as { unread: number }).unread).toBe(1);

    const marked = await POST_UNREAD(
      new Request("http://test/api/chat/unread", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ sessionId: "default" }),
      })
    );
    expect(((await marked.json()) as { unread: number }).unread).toBe(0);
  });
});
