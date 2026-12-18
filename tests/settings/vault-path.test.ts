import { expandHome } from "@/lib/settings/expand-home";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdtemp, mkdir, rm, writeFile, readFile, readdir } from "node:fs/promises";
import { tmpdir, homedir } from "node:os";
import path from "node:path";
import { resolveVaultPath, setProfileValue } from "@/lib/settings/profile";
import { GET, PUT } from "@/app/api/settings/vault/route";
import { DailyNotes } from "../vault/fact-fixture";
import { VaultStore } from "@/lib/vault/store";
import { rebuildIndex } from "@/lib/stats/habits";
import { weekRhythm } from "@/lib/stats/week";
import Database from "better-sqlite3";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { hostname } from "node:os";
import { beginVaultSwitch, finishVaultSwitch, acquireAiExecution, releaseAiExecution, vaultContext } from "@/lib/agent/vault-context";

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "vault-path-test-"));
  process.env.APP_DB_PATH = path.join(dir, "app.db");
  process.env.DATABASE_PATH = path.join(dir, "index.db");
});

afterEach(async () => {
  vi.restoreAllMocks();
  delete process.env.APP_DB_PATH;
  delete process.env.DATABASE_PATH;
  delete process.env.VAULT_PATH;
  await rm(dir, { recursive: true, force: true });
});

function db() {
  return path.join(dir, "app.db");
}

function putRequest(body: unknown): Request {
  return new Request("http://localhost/api/settings/vault", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("resolveVaultPath", () => {
  it("DB 优先于 env", () => {
    process.env.VAULT_PATH = "/env/vault";
    setProfileValue(db(), "vaultPath", "/db/vault");
    expect(resolveVaultPath(db())).toBe("/db/vault");
  });

  it("DB 为空回落 env,皆空回落 ./vault", () => {
    process.env.VAULT_PATH = "/env/vault";
    expect(resolveVaultPath(db())).toBe("/env/vault");
    delete process.env.VAULT_PATH;
    expect(resolveVaultPath(db())).toBe("./vault");
  });

  it("dbPath 为 null 时只用 env/缺省", () => {
    expect(resolveVaultPath(null)).toBe("./vault");
    process.env.VAULT_PATH = "/env/vault";
    expect(resolveVaultPath(null)).toBe("/env/vault");
  });
});

describe("expandHome", () => {
  it("展开 ~ 与 ~/", () => {
    expect(expandHome("~")).toBe(homedir());
    expect(expandHome("~/Sync/vault")).toBe(path.join(homedir(), "Sync/vault"));
  });

  it("普通路径原样返回", () => {
    expect(expandHome("/abs/vault")).toBe("/abs/vault");
    expect(expandHome("./vault")).toBe("./vault");
  });
});

describe("GET /api/settings/vault", () => {
  it("无覆盖时 source 为 env/default", async () => {
    process.env.VAULT_PATH = "./vault";
    let res = await GET();
    expect(((await res.json()) as { source: string }).source).toBe("env");
    delete process.env.VAULT_PATH;
    res = await GET();
    const body = (await res.json()) as { source: string; path: string };
    expect(body.source).toBe("default");
    expect(body.path).toBe("./vault");
  });

  it("有覆盖时 source 为 db 且返回覆盖值", async () => {
    const target = path.join(dir, "my-vault");
    await mkdir(target);
    setProfileValue(db(), "vaultPath", target);
    const res = await GET();
    const body = (await res.json()) as {
      source: string;
      path: string;
      valid: boolean;
    };
    expect(body.source).toBe("db");
    expect(body.path).toBe(target);
    expect(body.valid).toBe(true);
  });
});

describe("PUT /api/settings/vault", () => {
  it.each(["switch", "reset"])(
    "%s to an empty vault clears the previous vault's week counts",
    async (operation) => {
      const oldVault = path.join(dir, "old-vault");
      const emptyVault = path.join(dir, "empty-vault");
      await mkdir(emptyVault);
      process.env.VAULT_PATH = emptyVault;
      setProfileValue(db(), "vaultPath", oldVault);
      const store = new VaultStore(oldVault);
      await store.updateText("Personal/habits.json", () => JSON.stringify({ habits: [{ id: "h_sport001", name: "Exercise" }] }));
      await new DailyNotes(store).checkHabit("2026-09-07", "h_sport001", true);
      const indexPath = path.join(dir, "index.db");
      await rebuildIndex(store, indexPath);
      expect(weekRhythm(indexPath, "2026-09-09").map((day) => day.count)).toEqual([
        1, 0, 0, 0, 0, 0, 0,
      ]);

      const res = await PUT(
        putRequest({ path: operation === "reset" ? "  " : emptyVault }),
      );

      expect(res.status).toBe(200);
      expect((await res.json()).path).toBe(emptyVault);
      expect(resolveVaultPath(db())).toBe(emptyVault);
      expect(weekRhythm(indexPath, "2026-09-09").map((day) => day.count)).toEqual([
        0, 0, 0, 0, 0, 0, 0,
      ]);
    },
  );

  it("合法目录:存绝对路径,立即生效", async () => {
    const target = path.join(dir, "icloud-vault");
    await mkdir(target);
    const res = await PUT(putRequest({ path: target }));
    expect(res.status).toBe(200);
    expect(((await res.json()) as { path: string }).path).toBe(target);
    expect(resolveVaultPath(db())).toBe(target);
  });

  it("~ 路径展开后保存", async () => {
    // Never save the real home: vault setup owns its root AGENTS.md.
    const target = path.join(dir, "home");
    await mkdir(target);
    const res = await PUT(putRequest({ path: target }));
    expect(res.status).toBe(200);
    expect(resolveVaultPath(db())).toBe(target);
  });

  it("目录不存在:400 且不写入", async () => {
    const res = await PUT(putRequest({ path: path.join(dir, "nope") }));
    expect(res.status).toBe(400);
    expect(resolveVaultPath(db())).toBe("./vault");
  });

  it("路径是文件:400", async () => {
    const file = path.join(dir, "a-file");
    await writeFile(file, "x");
    const res = await PUT(putRequest({ path: file }));
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toContain("不是目录");
  });

  it("空字符串:清除覆盖,回落 env", async () => {
    const target = path.join(dir, "fallback");
    await mkdir(target);
    process.env.VAULT_PATH = target;
    setProfileValue(db(), "vaultPath", "/db/vault");
    const res = await PUT(putRequest({ path: "  " }));
    expect(res.status).toBe(200);
    expect(resolveVaultPath(db())).toBe(target);
  });

  it("path 非字符串:400", async () => {
    const res = await PUT(putRequest({ path: 42 }));
    expect(res.status).toBe(400);
  });
});

describe("obsidianLocalPath(本机 Obsidian 仓库路径)", () => {
  it("GET 默认返回 null,两种模式都有该字段", async () => {
    let body = (await (await GET()).json()) as { obsidianLocalPath?: string | null };
    expect(body.obsidianLocalPath).toBeNull();
    process.env.VAULT_PATH_LOCKED = "1";
    try {
      body = (await (await GET()).json()) as { obsidianLocalPath?: string | null };
      expect(body.obsidianLocalPath).toBeNull();
    } finally { delete process.env.VAULT_PATH_LOCKED; }
  });

  it("非锁定模式:PUT 写入并读回,不影响 vaultPath", async () => {
    const res = await PUT(putRequest({ obsidianLocalPath: "/Users/a/Notes" }));
    expect(res.status).toBe(200);
    const body = (await (await GET()).json()) as { obsidianLocalPath?: string | null };
    expect(body.obsidianLocalPath).toBe("/Users/a/Notes");
    expect(resolveVaultPath(db())).toBe("./vault");
  });

  it("空字符串:清除,GET 回落 null", async () => {
    await PUT(putRequest({ obsidianLocalPath: "/Users/a/Notes" }));
    const res = await PUT(putRequest({ obsidianLocalPath: "  " }));
    expect(res.status).toBe(200);
    const body = (await (await GET()).json()) as { obsidianLocalPath?: string | null };
    expect(body.obsidianLocalPath).toBeNull();
  });

  it("非字符串:400;超长:400", async () => {
    expect((await PUT(putRequest({ obsidianLocalPath: 42 }))).status).toBe(400);
    expect((await PUT(putRequest({ obsidianLocalPath: `/${"x".repeat(500)}` }))).status).toBe(400);
  });

  it("写 obsidianLocalPath 不进入 vault 切换:AI 执行持锁时仍可保存", async () => {
    const owner = beginVaultSwitch(db());
    finishVaultSwitch(db(), "old", { ready: true, error: null }, owner);
    const lease = acquireAiExecution(db());
    try {
      expect((await PUT(putRequest({ path: dir }))).status).toBe(409);
      const res = await PUT(putRequest({ obsidianLocalPath: "/Users/a/Notes" }));
      expect(res.status).toBe(200);
    } finally { releaseAiExecution(db(), lease); }
  });
});


it("GET never initializes, saving initializes the selected vault", async () => {
  process.env.VAULT_PATH = dir;
  await GET();
  expect(await readdir(dir)).not.toContain("AGENTS.md");
  const response = await PUT(putRequest({ path: dir }));
  expect(response.status).toBe(200);
  expect((await response.json()).aiSetup.ready).toBe(true);
  expect(await readFile(path.join(dir, "CLAUDE.md"), "utf8")).toBe("@AGENTS.md\n");
});

it("setup failure keeps the saved directory available manually and exposes its error", async () => {
  await mkdir(path.join(dir, "AGENTS.md"));
  const response = await PUT(putRequest({ path: dir }));
  expect(response.status).toBe(200);
  expect(resolveVaultPath(db())).toBe(dir);
  expect((await response.json()).aiSetup.error).toContain("AGENTS.md");
  expect(vaultContext(db()).ready).toBe(false);
  expect((await (await GET()).json()).aiSetup.error).toContain("AGENTS.md");
});

it("an active execution rejects switching before touching the target", async () => {
  const owner = beginVaultSwitch(db());
  finishVaultSwitch(db(), "old", { ready: true, error: null }, owner);
  const lease = acquireAiExecution(db());
  try {
    expect((await PUT(putRequest({ path: dir }))).status).toBe(409);
    expect(await readdir(dir)).not.toContain("AGENTS.md");
  } finally { releaseAiExecution(db(), lease); }
});

it("valid save cancels active execution then switches; invalid roots never call cancellation", async () => {
  const owner = beginVaultSwitch(db());
  finishVaultSwitch(db(), "old", { ready: true, error: null }, owner);
  const lease = acquireAiExecution(db());
  const fetcher = vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
    expect(vaultContext(db()).switching).toBe(true);
    expect(resolveVaultPath(db())).toBe("./vault");
    expect(() => acquireAiExecution(db())).toThrow();
    releaseAiExecution(db(), lease);
    return Response.json({ ok: true });
  });
  vi.stubEnv("DSH_INTERNAL_SECRET", "test-only");
  try {
    expect((await PUT(putRequest({ path: path.join(dir, "missing") }))).status).toBe(400);
    expect(fetcher).not.toHaveBeenCalled();
    expect((await PUT(putRequest({ path: dir }))).status).toBe(200);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(resolveVaultPath(db())).toBe(dir);
  } finally { vi.unstubAllEnvs(); }
});

it("same-path save repairs an uninitialized switch left by a dead local owner", async () => {
  process.env.VAULT_PATH = dir;
  const child = spawn(process.execPath, ["-e", ""], { stdio: "ignore" });
  await once(child, "exit");
  beginVaultSwitch(db());
  const sql = new Database(db());
  sql.prepare("UPDATE ai_vault_context SET value=? WHERE id=1").run(JSON.stringify({
    ...vaultContext(db()), switchOwner: { token: "abandoned", pid: child.pid, host: hostname() },
  }));
  sql.close();
  const response = await PUT(putRequest({ path: dir }));
  expect(response.status).toBe(200);
  expect(vaultContext(db())).toMatchObject({ ready: true, switching: false, root: dir });
});
