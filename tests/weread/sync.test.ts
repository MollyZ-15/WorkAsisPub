import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { mkdtemp, mkdir, rm, writeFile, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { VaultStore } from "@/lib/vault/store";
import { createBook, parseBook, readBook, saveReview, bookRel } from "@/lib/library/library";
import {
  appendBookmarks,
  syncWeread,
  syncWereadIfDue,
  wereadStatus,
  WEREAD_RECONFIG_GUIDE,
} from "@/lib/weread/sync";
import { WereadAuthError, getReadInfo } from "@/lib/weread/client";
import { getCredential } from "@/lib/settings/credentials";
import { upsertGoal } from "@/lib/goals/goals";
import { listAchievements } from "@/lib/achievements/achievements";

let vaultDir: string;
let dataDir: string;

beforeEach(async () => {
  vaultDir = await mkdtemp(path.join(tmpdir(), "weread-vault-"));
  dataDir = await mkdtemp(path.join(tmpdir(), "weread-data-"));
  process.env.VAULT_PATH = vaultDir;
});

afterEach(async () => {
  delete process.env.WEREAD_COOKIE;
  delete process.env.VAULT_PATH;
  await rm(vaultDir, { recursive: true, force: true });
  await rm(dataDir, { recursive: true, force: true });
});

function store() {
  return new VaultStore(vaultDir);
}
function appDb() {
  return path.join(dataDir, "app.db");
}

/** 假 weread 服务端:按 URL 路由到 notebooks/readinfo/bookmarklist。 */
function fakeWeread(opts: {
  expired?: boolean;
  progress?: number;
  finished?: boolean;
  marks?: string[];
} = {}) {
  const fetchImpl = (async (input: string | URL | Request) => {
    const url = String(input);
    if (opts.expired) {
      return {
        ok: true,
        status: 200,
        json: async () => ({ errcode: -2012 }),
      } as Response;
    }
    if (url.includes("/api/user/notebook")) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          books: [{ book: { bookId: "b1", title: "活着", author: "余华" } }],
        }),
      } as Response;
    }
    if (url.includes("/book/readinfo")) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          markedStatus: opts.finished ? 4 : 2,
          readingProgress: opts.progress ?? 42,
        }),
      } as Response;
    }
    if (url.includes("/book/bookmarklist")) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          updated: (opts.marks ?? ["人是为活着本身而活着"]).map((t) => ({
            markText: t,
            chapterName: "第一章",
          })),
        }),
      } as Response;
    }
    throw new Error(`未 mock 的 URL: ${url}`);
  }) as unknown as typeof fetch;
  return fetchImpl;
}

describe("appendBookmarks 只追加", () => {
  it("无区块时文末补建;有区块时只追加新划线,正文不动", () => {
    const raw = "---\nstatus: reading\n---\n\n我的观后感正文。\n";
    const once = appendBookmarks(raw, [{ markText: "划线一", chapter: "第一章" }]);
    expect(once).toContain("我的观后感正文。");
    expect(once).toContain("## 划线素材");
    expect(once).toContain("- 划线一（第一章）");

    const twice = appendBookmarks(once, [
      { markText: "划线一", chapter: "第一章" }, // 重复,不再追加
      { markText: "划线二" },
    ]);
    expect(twice.match(/划线一/g)).toHaveLength(1);
    expect(twice).toContain("- 划线二");
    expect(twice).toContain("我的观后感正文。");
    expect(appendBookmarks(twice, [])).toBe(twice);
  });
});

describe("saveReview 保留划线素材区", () => {
  it("观后感整体替换时划线区原样保留", async () => {
    await mkdir(path.join(vaultDir, "Personal/Library"), { recursive: true });
    await writeFile(
      path.join(vaultDir, bookRel("活着")),
      "---\nstatus: reading\n---\n\n旧观后感。\n\n## 划线素材\n\n<!-- workasis:weread:start -->\n- 划线一\n<!-- workasis:weread:end -->\n"
    );
    await saveReview(store(), "活着", "新观后感。");
    const raw = await readFile(path.join(vaultDir, bookRel("活着")), "utf8");
    expect(raw).toContain("新观后感。");
    expect(raw).toContain("- 划线一");
    expect(raw).not.toContain("旧观后感");
    const book = (await readBook(store(), "活着"))!;
    expect(book.review).toBe("新观后感。");
    expect(book.bookmarks).toEqual(["划线一"]);
  });
});

describe("syncWeread", () => {
  it("persists library goal milestones when a synced book becomes done", async () => {
    await upsertGoal(store(), { title: "Reading", year: 2026, status: "active", metric: { source: "library", target: 4 } });
    await createBook(store(), { title: "活着", author: "余华", status: "reading" });
    await syncWeread(store(), appDb(), { cookie: "c", fetchImpl: fakeWeread({ progress: 100, finished: true }) });
    expect((await listAchievements(store())).achievements.map(a => a.milestone?.threshold)).toEqual([25]);
  });
  it("does not assign an ID held by a renamed book to another legacy match", async () => {
    await createBook(store(), { title: "Renamed", author: "余华" });
    await store().updateFrontmatter(bookRel("Renamed"), (fm) => { fm.wereadBookId = "b1"; });
    await createBook(store(), { title: "活着", author: "余华" });
    const result = await syncWeread(store(), appDb(), { cookie: "c", fetchImpl: fakeWeread() });
    expect(result.matchedBooks).toBe(1);
    expect((await readBook(store(), "活着"))?.wereadBookId).toBeUndefined();
  });
  it("skips all local books with duplicate mapped IDs", async () => {
    for (const title of ["First", "Second"]) {
      await createBook(store(), { title, author: "余华" });
      await store().updateFrontmatter(bookRel(title), (fm) => { fm.wereadBookId = "b1"; });
    }
    const result = await syncWeread(store(), appDb(), { cookie: "c", fetchImpl: fakeWeread() });
    expect(result.matchedBooks).toBe(0);
    expect((await readBook(store(), "First"))?.progress).toBeUndefined();
    expect((await readBook(store(), "Second"))?.progress).toBeUndefined();
  });
  it("进度写回 frontmatter;读完不伪造 finished;划线只追加", async () => {
    await createBook(store(), { title: "活着", author: "余华", status: "reading", progress: 30 });
    const r = await syncWeread(store(), appDb(), {
      cookie: "c",
      fetchImpl: fakeWeread({ progress: 100, finished: true, marks: ["金句A", "金句A", "金句B"] }),
    });
    expect(r.state).toBe("ok");
    expect(r.matchedBooks).toBe(1);

    const book = (await readBook(store(), "活着"))!;
    expect(book.status).toBe("done");
    expect(book.progress).toBe(100);
    expect(book.finished).toBeUndefined();
    expect(book.bookmarks).toEqual(["金句A（第一章）", "金句B（第一章）"]);

    // 再同步一次:无重复划线,状态不变
    const r2 = await syncWeread(store(), appDb(), {
      cookie: "c",
      fetchImpl: fakeWeread({ progress: 100, finished: true, marks: ["金句A", "金句B"] }),
    });
    expect(r2.state).toBe("ok");
    expect((await readBook(store(), "活着"))!.bookmarks).toHaveLength(2);

    const st = wereadStatus(appDb());
    expect(st.state).toBe("ok");
    expect(st.lastSyncAt).not.toBeNull();
  });

  it("cookie 过期 → 状态灯 expired + 重配引导", async () => {
    const r = await syncWeread(store(), appDb(), {
      cookie: "c",
      fetchImpl: fakeWeread({ expired: true }),
    });
    expect(r.state).toBe("expired");
    const st = wereadStatus(appDb());
    expect(st.state).toBe("expired");
    expect(st.message).toBe(WEREAD_RECONFIG_GUIDE);
  });

  it("未配置 cookie → unconfigured,不请求网络", async () => {
    const r = await syncWeread(store(), appDb(), { cookie: "  " });
    expect(r.state).toBe("unconfigured");
    expect(wereadStatus(appDb()).state).toBe("unconfigured");
  });

  it("响应 set-cookie 轮换 → 写回凭据存储,后续请求带新 cookie", async () => {
    const seenCookies: string[] = [];
    const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      seenCookies.push(String((init?.headers as Record<string, string>)?.Cookie ?? ""));
      const headers = new Headers();
      if (url.includes("/api/user/notebook")) {
        headers.append("set-cookie", "wr_skey=ROTATED; Path=/");
        headers.append("set-cookie", "other=1; Path=/");
        return new Response(
          JSON.stringify({ books: [{ book: { bookId: "b1", title: "活着", author: "余华" } }] }),
          { status: 200, headers }
        );
      }
      if (url.includes("/book/readinfo")) {
        return new Response(JSON.stringify({ markedStatus: 2, readingProgress: 42 }), {
          status: 200,
        });
      }
      if (url.includes("/book/bookmarklist")) {
        return new Response(JSON.stringify({ updated: [] }), { status: 200 });
      }
      throw new Error(`未 mock 的 URL: ${url}`);
    }) as unknown as typeof fetch;

    await createBook(store(), { title: "活着", author: "余华", status: "reading" });
    const r = await syncWeread(store(), appDb(), { cookie: "wr_skey=OLD", fetchImpl });
    expect(r.state).toBe("ok");

    // 凭据存储已写回轮换后的 cookie(保留旧键、忽略非 wr_*)
    const stored = getCredential<{ cookie?: string }>(appDb(), "weread");
    expect(stored?.cookie).toContain("wr_skey=ROTATED");
    expect(stored?.cookie).not.toContain("other");
    // 同一次同步内后续请求已用新 cookie
    expect(seenCookies[0]).toBe("wr_skey=OLD");
    expect(seenCookies.slice(1).every((c) => c.includes("wr_skey=ROTATED"))).toBe(true);
  });

  it("响应无 cookie 轮换 → 不动凭据存储", async () => {
    const r = await syncWeread(store(), appDb(), { cookie: "wr_skey=OLD", fetchImpl: fakeWeread() });
    expect(r.state).toBe("ok");
    expect(getCredential(appDb(), "weread")).toBeNull();
  });

  it("懒同步:间隔内不重复拉取", async () => {
    const t0 = new Date("2026-09-09T10:00:00Z");
    const r1 = await syncWereadIfDue(store(), appDb(), {
      cookie: "c",
      fetchImpl: fakeWeread(),
      now: () => t0,
    });
    expect(r1?.state).toBe("ok");
    // 1 小时后(默认间隔 6h):跳过
    const r2 = await syncWereadIfDue(store(), appDb(), {
      cookie: "c",
      fetchImpl: fakeWeread(),
      now: () => new Date("2026-09-09T11:00:00Z"),
    });
    expect(r2).toBeNull();
    // 7 小时后:重新拉
    const r3 = await syncWereadIfDue(store(), appDb(), {
      cookie: "c",
      fetchImpl: fakeWeread(),
      now: () => new Date("2026-09-09T17:00:00Z"),
    });
    expect(r3?.state).toBe("ok");
  });
});

describe("client 宽容解析", () => {
  it("readinfo:finished 归一到 100;errcode -2012 抛 WereadAuthError", async () => {
    const info = await getReadInfo("c", "b1", fakeWeread({ finished: true }));
    expect(info).toEqual({ progress: 100, finished: true });
    await expect(getReadInfo("c", "b1", fakeWeread({ expired: true }))).rejects.toBeInstanceOf(
      WereadAuthError
    );
  });
});
