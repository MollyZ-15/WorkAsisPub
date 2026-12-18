import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, mkdir, rm, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { VaultStore } from "@/lib/vault/store";
import {
  bookRel,
  createBook,
  listBooks,
  parseBook,
  readBook,
  saveReview,
  updateBook,
} from "@/lib/library/library";
import { completeBookMeta, parseBookMeta } from "@/lib/library/ai";
import { upsertGoal } from "@/lib/goals/goals";
import { listGoalsWithProgress } from "@/lib/goals/progress";
import type { AgentGateway } from "@/lib/agent/gateway";
import { GET as libraryGET, POST as libraryPOST } from "@/app/api/library/route";
import {
  GET as bookGET,
  PUT as bookPUT,
} from "@/app/api/library/[title]/route";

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

beforeEach(async () => {
  vaultDir = await mkdtemp(path.join(tmpdir(), "lib-vault-"));
  dataDir = await mkdtemp(path.join(tmpdir(), "lib-data-"));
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

function store() {
  return new VaultStore(vaultDir);
}

describe("读写层", () => {
  it("创建/读取/列表;观后感正文往返", async () => {
    await createBook(store(), {
      title: "活着",
      author: "余华",
      year: 1993,
      status: "reading",
      progress: 40,
    });
    const book = await readBook(store(), "活着");
    expect(book).not.toBeNull();
    expect(book!.author).toBe("余华");
    expect(book!.year).toBe(1993);
    expect(book!.status).toBe("reading");
    expect(book!.progress).toBe(40);
    expect(book!.review).toBe("");

    await saveReview(store(), "活着", "# 观后感\n\n哭了好几次。");
    const after = await readBook(store(), "活着");
    expect(after!.review).toBe("# 观后感\n\n哭了好几次。");
    // frontmatter 不动
    expect(after!.author).toBe("余华");
    // Obsidian 打开同一文件可见
    const raw = await readFile(path.join(vaultDir, bookRel("活着")), "utf8");
    expect(raw).toContain("哭了好几次");
    expect(raw).toContain("author: 余华");

    expect((await listBooks(store())).map((b) => b.title)).toEqual(["活着"]);
  });

  it("listBooks 排除 syncthing 冲突副本(同一份 frontmatter 的拷贝不是另一本书)", async () => {
    await createBook(store(), { title: "活着" });
    const raw = await readFile(path.join(vaultDir, bookRel("活着")), "utf8");
    await writeFile(path.join(vaultDir, "Personal/Library/活着.sync-conflict-20260918-212234-XMUAX5Z.md"), raw);
    expect((await listBooks(store())).map((b) => b.title)).toEqual(["活着"]);
  });

  it("同名书自动追加序号;非法书名抛错", async () => {
    const r1 = await createBook(store(), { title: "活着" });
    const r2 = await createBook(store(), { title: "活着" });
    expect(r1).toBe("Personal/Library/活着.md");
    expect(r2).toBe("Personal/Library/活着-2.md");
    expect(bookRel("a/b")).toBe("Personal/Library/ab.md");
    expect(() => bookRel("  ")).toThrow();
  });

  it("updateBook 合并 frontmatter、正文不动;状态日期自动落", async () => {
    await createBook(store(), { title: "活着", status: "want" });
    await saveReview(store(), "活着", "已写的观后感");
    await updateBook(store(), "活着", { status: "reading" });
    let book = (await readBook(store(), "活着"))!;
    expect(book.status).toBe("reading");
    expect(book.started).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(book.review).toBe("已写的观后感");

    await updateBook(store(), "活着", { status: "done", rating: 5 });
    book = (await readBook(store(), "活着"))!;
    expect(book.status).toBe("done");
    expect(book.finished).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(book.rating).toBe(5);

    await expect(updateBook(store(), "不存在", { rating: 1 })).rejects.toThrow();
    await expect(saveReview(store(), "不存在", "x")).rejects.toThrow();
  });

  it("parseBook 容忍损坏 frontmatter(按 want)", () => {
    const b = parseBook("Personal/Library/x.md", "正文只有这些");
    expect(b.status).toBe("want");
    expect(b.review).toBe("正文只有这些");
  });
});

describe("标记读完 → library 类目标进度 +1", () => {
  it("status=done 自动计入(按 finished 过滤周期)", async () => {
    await upsertGoal(store(), {
      year: 2026,
      title: "今年读12本书",
      status: "active",
      metric: { source: "library", target: 12 },
    });
    const today = new Date().toISOString().slice(0, 10);
    const before = await listGoalsWithProgress(
      store(),
      path.join(dataDir, "index.db"),
      today
    );
    expect(before[0].progress.current).toBe(0);

    await createBook(store(), { title: "活着", status: "done" });
    const after = await listGoalsWithProgress(
      store(),
      path.join(dataDir, "index.db"),
      today
    );
    expect(after[0].progress.current).toBe(1);
  });
});

describe("AI 补全", () => {
  it("parseBookMeta 宽容解析;坏输入返回 {}", () => {
    expect(
      parseBookMeta('{"author":"余华","year":1993,"cover":"https://x/c.jpg"}')
    ).toEqual({ author: "余华", year: 1993, cover: "https://x/c.jpg" });
    expect(parseBookMeta("不知道")).toEqual({});
    expect(parseBookMeta('{"author":"x","cover":"not-a-url"}')).toEqual({
      author: "x",
    });
  });

  it("completeBookMeta 经网关补全;网关故障返回 {}", async () => {
    const meta = await completeBookMeta(
      "活着",
      store(),
      stubGateway('{"author":"余华","year":1993}')
    );
    expect(meta).toEqual({ author: "余华", year: 1993 });
    const broken: AgentGateway = {
      registerTools() {},
      // eslint-disable-next-line require-yield
      async *chat() {
        throw new Error("down");
      },
    };
    expect(await completeBookMeta("活着", store(), broken)).toEqual({});
  });
});

describe("API", () => {
  it("POST 建书(AI 补全)→ GET 列表 → GET/PUT 详情 全链路", async () => {
    const created = await libraryPOST(
      new Request("http://test/api/library", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: "活着", status: "reading" }),
      })
    );
    expect(created.status).toBe(200);
    const createdBody = (await created.json()) as {
      rel: string;
      items: Array<{ title: string }>;
    };
    expect(createdBody.rel).toBe("Personal/Library/活着.md");
    expect(createdBody.items).toHaveLength(1);

    const list = await libraryGET();
    expect(((await list.json()) as { items: unknown[] }).items).toHaveLength(1);

    const detail = await bookGET(new Request("http://test/x"), {
      params: Promise.resolve({ title: "活着" }),
    });
    expect(detail.status).toBe(200);
    expect(((await detail.json()) as { title: string }).title).toBe("活着");

    const updated = await bookPUT(
      new Request("http://test/api/library/活着", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "done", rating: 5, review: "很好" }),
      }),
      { params: Promise.resolve({ title: "活着" }) }
    );
    expect(updated.status).toBe(200);
    const book = (await updated.json()) as {
      status: string;
      rating: number;
      review: string;
      finished?: string;
    };
    expect(book.status).toBe("done");
    expect(book.rating).toBe(5);
    expect(book.review).toBe("很好");
    expect(book.finished).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("校验:空 title 400;坏 status 400;坏 rating 400;未知书 404", async () => {
    const empty = await libraryPOST(
      new Request("http://test/api/library", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: " " }),
      })
    );
    expect(empty.status).toBe(400);

    const badStatus = await bookPUT(
      new Request("http://test/x", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "lost" }),
      }),
      { params: Promise.resolve({ title: "活着" }) }
    );
    expect(badStatus.status).toBe(400);

    const badRating = await bookPUT(
      new Request("http://test/x", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rating: 9 }),
      }),
      { params: Promise.resolve({ title: "活着" }) }
    );
    expect(badRating.status).toBe(400);

    const missing = await bookGET(new Request("http://test/x"), {
      params: Promise.resolve({ title: "不存在" }),
    });
    expect(missing.status).toBe(404);

    const missingPut = await bookPUT(
      new Request("http://test/x", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rating: 4 }),
      }),
      { params: Promise.resolve({ title: "不存在" }) }
    );
    expect(missingPut.status).toBe(404);
  });
});
