import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { appendFile, mkdtemp, rm } from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import Database from "better-sqlite3";
import { GET, POST } from "@/app/api/internal/ai-context/route";
import { DOMAIN_RULE_FILES, domainRules } from "@/lib/agent/rules";
import { sessionDomain, setSessionDomain } from "@/lib/agent/vault-context";
import { initializeCurrentVaultAi } from "@/lib/vault/ai-startup";
import { setAiEnabled } from "@/lib/settings/ai";
import { ensureWorkScaffold, WORK_DIR } from "@/lib/work/scaffold";

/**
 * 归属隔离（spec work-mode/domain-isolation）。
 *
 * 生活与工作两侧各写一句只在对方不该出现的话（哨兵），断言互斥——比断言
 * 「不含某关键词」结实：关键词会随文档改写飘走，哨兵不会。
 */
let root: string;
let db: string;

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "context-domain-"));
  db = path.join(root, "app.db");
  vi.stubEnv("APP_DB_PATH", db);
  vi.stubEnv("VAULT_PATH", root);
  vi.stubEnv("DSH_INTERNAL_SECRET", "test-only");
  setAiEnabled(db, true);
  await initializeCurrentVaultAi();
  expect((await ensureWorkScaffold(root)).ready).toBe(true);
  await appendFile(path.join(root, "AGENTS.md"), "\nLIFE-ONLY-SENTINEL\n");
  await appendFile(path.join(root, WORK_DIR, "AGENTS.md"), "\nWORK-ONLY-SENTINEL\n");
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

function request(body?: unknown, session = "") {
  return new Request(
    `http://localhost/api/internal/ai-context${session ? `?sessionId=${session}` : ""}`,
    {
      method: body ? "POST" : "GET",
      headers: { "x-dsh-internal": "test-only", "content-type": "application/json" },
      ...(body ? { body: JSON.stringify(body) } : {}),
    }
  );
}

/** 走真实准入路径建会话：每次建会话都有自己的 lease。 */
async function bind(sessionId: string, options: Record<string, unknown> = {}) {
  const { lease } = await (await POST(request({ action: "acquire" }))).json();
  return POST(request({ action: "bind", lease, sessionId, ...options }));
}

describe("规则文档分组", () => {
  it("两份清单互不相交，生活侧不落在工作区目录下", () => {
    const underWork = (rel: string) => rel === WORK_DIR || rel.startsWith(`${WORK_DIR}/`);
    expect(DOMAIN_RULE_FILES.life.some(underWork)).toBe(false);
    expect(DOMAIN_RULE_FILES.work.every(underWork)).toBe(true);
    expect(DOMAIN_RULE_FILES.life.filter((rel) => DOMAIN_RULE_FILES.work.includes(rel))).toEqual([]);
  });

  it("domainRules 只读本归属的文档：两边都看不到对方的哨兵", async () => {
    const life = await domainRules(root, "life");
    const work = await domainRules(root, "work");
    expect(life).toContain("LIFE-ONLY-SENTINEL");
    expect(life).not.toContain("WORK-ONLY-SENTINEL");
    expect(work).toContain("WORK-ONLY-SENTINEL");
    expect(work).not.toContain("LIFE-ONLY-SENTINEL");
  });

  it("规则文档缺失时抛错，而不是降级成一份没有规则的上下文", async () => {
    await rm(path.join(root, WORK_DIR, "schema.md"));
    await expect(domainRules(root, "work")).rejects.toThrow();
  });
});

describe("会话归属", () => {
  it("按发起入口取规则：生活会话读不到工作区，工作会话读不到生活侧", async () => {
    expect((await bind("life-1")).status).toBe(200);
    expect((await bind("work-1", { domain: "work" })).status).toBe(200);

    const life = await (await GET(request(undefined, "life-1"))).json();
    expect(life.domain).toBe("life");
    expect(life.rules).toContain("LIFE-ONLY-SENTINEL");
    expect(life.rules).not.toContain("WORK-ONLY-SENTINEL");

    const work = await (await GET(request(undefined, "work-1"))).json();
    expect(work.domain).toBe("work");
    expect(work.rules).toContain("WORK-ONLY-SENTINEL");
    expect(work.rules).not.toContain("LIFE-ONLY-SENTINEL");
  });

  it("规则读不到时会话取用失败，而不是拿到一份空规则", async () => {
    expect((await bind("work-1", { domain: "work" })).status).toBe(200);
    await rm(path.join(root, WORK_DIR, "AGENTS.md"));
    expect((await GET(request(undefined, "work-1"))).status).toBe(409);
  });

  it("非法归属报错，而不是静默落成生活侧", async () => {
    const { lease } = await (await POST(request({ action: "acquire" }))).json();
    expect((await POST(request({ action: "bind", lease, sessionId: "bad", domain: "all" }))).status).toBe(400);
    expect((await POST(request({ action: "bind", lease, sessionId: "bad", inheritFrom: 7 }))).status).toBe(400);
    // 没有落成「生活侧会话」这种东西：它根本不存在。
    expect((await GET(request(undefined, "bad"))).status).toBe(409);
  });

  it("分叉继承源会话的归属，不按分叉那一刻的模式重判", async () => {
    expect((await bind("work-source", { domain: "work" })).status).toBe(200);
    expect((await bind("work-branch", { inheritFrom: "work-source" })).status).toBe(200);
    expect(sessionDomain(db, "work-branch")).toBe("work");

    expect((await bind("life-source")).status).toBe(200);
    expect((await bind("life-branch", { inheritFrom: "life-source" })).status).toBe(200);
    expect(sessionDomain(db, "life-branch")).toBe("life");
  });

  it("归属只在建会话时落一次，重复绑定不改写", async () => {
    expect((await bind("once", { domain: "work" })).status).toBe(200);
    expect((await bind("once", { domain: "life" })).status).toBe(200);
    expect(sessionDomain(db, "once")).toBe("work");
  });

  it("未知会话按 Life 读（引入归属之前的老会话都是生活侧的）", () => {
    expect(sessionDomain(db, "never-bound")).toBe("life");
  });

  it("应用侧自己发起的会话事后补记归属；会话行不存在时是空操作", async () => {
    expect((await bind("app-side")).status).toBe(200);
    expect(sessionDomain(db, "app-side")).toBe("life");
    setSessionDomain(db, "app-side", "work");
    expect(sessionDomain(db, "app-side")).toBe("work");
    expect(() => setSessionDomain(db, "never-bound", "work")).not.toThrow();
    expect(sessionDomain(db, "never-bound")).toBe("life");
  });
});

describe("归属列迁移", () => {
  it("既有会话库补列时按列默认值落 Life，不重写任何已有行", () => {
    const file = path.join(root, "legacy.db");
    const legacy = new Database(file);
    legacy.exec("CREATE TABLE ai_vault_sessions (id TEXT PRIMARY KEY, generation TEXT NOT NULL)");
    legacy.prepare("INSERT INTO ai_vault_sessions VALUES (?, ?)").run("old-session", "generation-1");
    legacy.close();

    expect(sessionDomain(file, "old-session")).toBe("life");

    const check = new Database(file, { readonly: true });
    try {
      const columns = check.prepare("PRAGMA table_info(ai_vault_sessions)").all() as Array<{ name: string; notnull: number; dflt_value: string | null }>;
      const column = columns.find((c) => c.name === "domain");
      // 默认值就是缺省归属本身：以后不带 domain 的插入自动落 Life。
      expect(column?.dflt_value).toBe("'life'");
      expect(column?.notnull).toBe(1);
      expect(check.prepare("SELECT generation, domain FROM ai_vault_sessions WHERE id=?").get("old-session"))
        .toEqual({ generation: "generation-1", domain: "life" });
    } finally {
      check.close();
    }
  });
});
