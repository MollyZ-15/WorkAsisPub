import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
vi.mock("server-only", () => ({}));
import { GET, POST } from "@/app/api/settings/integrations/weread/api-key/route";
import { getCredential, setCredential } from "@/lib/settings/credentials";
import { appDbPath } from "@/lib/env";

let dir: string;
const KEY = "wrk-private-test-key";
const post = (key?: string) => POST(new Request("http://test/api/settings/integrations/weread/api-key", {
  method: "POST", body: JSON.stringify(key === undefined ? {} : { key }),
}));
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "weread-key-"));
  vi.stubEnv("DATABASE_PATH", path.join(dir, "index.db"));
});
afterEach(async () => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); await rm(dir, { recursive: true, force: true }); });

function mockSuccess(empty = false) {
  const fetcher = vi.fn(async (_url: string, init: RequestInit) => {
    const body = JSON.parse(init.body as string);
    const payloads: Record<string, unknown> = {
      "/shelf/sync": { books: empty ? [] : [{ bookId: "b1", title: "PRIVATE TITLE" }], albums: [], mp: {} },
      "/user/notebooks": { books: empty ? [] : [{ bookId: "b1" }], totalNoteCount: 3, totalBookCount: 1, hasMore: 1 },
      "/book/info": { bookId: "b1", title: "PRIVATE TITLE", author: "PRIVATE AUTHOR" },
      "/book/getprogress": { book: { progress: 0, recordReadingTime: 0 } },
      "/book/bookmarklist": { updated: [] },
      "/review/list/mine": { reviews: [{ review: { content: "PRIVATE NOTE", abstract: "PRIVATE HIGHLIGHT" } }], totalCount: 4, hasMore: 1 },
    };
    return Response.json(payloads[body.api_name]);
  });
  vi.stubGlobal("fetch", fetcher);
  return fetcher;
}

describe("WeRead API Key diagnostics", () => {
  it("saves independently, sends flat documented requests, returns only aggregates, and retests without repasting", async () => {
    setCredential(appDbPath(), "weread", { cookie: "existing-cookie" });
    const fetcher = mockSuccess();
    const response = await post(KEY);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const result = await response.json();
    expect(result.saved).toBe(true);
    expect(result.attempt.success).toBe(true);
    expect(result.attempt.checks[4].counts).toEqual({ "本次返回划线": 0 });
    expect(result.attempt.checks[5].hasMore).toBe(true);
    expect(fetcher).toHaveBeenCalledTimes(6);
    for (const [url, init] of fetcher.mock.calls) {
      expect(url).toBe("https://i.weread.qq.com/api/agent/gateway");
      expect(init).toMatchObject({ method: "POST", redirect: "error", cache: "no-store", headers: { Authorization: `Bearer ${KEY}` } });
      expect(init.signal).toBeInstanceOf(AbortSignal);
      expect(JSON.parse(init.body as string)).toMatchObject({ skill_version: "1.0.6" });
      expect(JSON.parse(init.body as string)).not.toHaveProperty("params");
    }
    expect(JSON.parse(fetcher.mock.calls[5][1].body as string)).toMatchObject({ bookid: "b1", count: 20, synckey: 0 });
    const raw = JSON.stringify(result);
    for (const secret of [KEY, "PRIVATE", "existing-cookie"]) expect(raw).not.toContain(secret);
    expect(getCredential(appDbPath(), "weread")).toEqual({ cookie: "existing-cookie" });
    expect(JSON.stringify(getCredential(appDbPath(), "weread-api-key"))).not.toContain("PRIVATE");
    const repeated = await (await post()).json();
    expect(repeated.connection.firstVerifiedAt).toBe(result.connection.firstVerifiedAt);
    expect(repeated.connection.savedAt).toBe(result.connection.savedAt);
    expect(JSON.stringify(await GET().json())).not.toContain(KEY);
  });

  it.each([
    [401, { error: KEY }, "auth", "rejected"],
    [403, { error: KEY }, "permission", "unknown"],
    [500, { error: KEY }, "service", "unknown"],
    [200, { errcode: -2012, errmsg: KEY }, "service", "unknown"],
    [200, { upgrade_info: { message: KEY } }, "response", "unknown"],
    [200, {}, "response", "unknown"],
  ])("sanitizes HTTP %s / gateway failures without guessing expiry", async (status, payload, state, auth) => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json(payload, { status })));
    const result = await (await post(KEY)).json();
    expect(result.saved).toBe(false);
    expect(result.attempt.checks[0].state).toBe(state);
    expect(result.attempt.auth).toBe(auth);
    expect(JSON.stringify(result)).not.toContain(KEY);
    expect((await GET().json()).configured).toBe(false);
  });

  it("keeps saved key/history on failed replacement and records same-key network failure", async () => {
    mockSuccess(true);
    const first = await (await post(KEY)).json();
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error(KEY); }));
    const failed = await (await post("wrk-other-key")).json();
    expect(failed.saved).toBe(false);
    expect(failed.connection).toEqual(first.connection);
    const repeated = await (await post()).json();
    expect(repeated.attempt.checks[0].state).toBe("network");
    expect(repeated.connection.lastFailureAt).toBeTruthy();
    expect(repeated.connection.lastSuccessAt).toBe(first.connection.lastSuccessAt);
    expect(JSON.stringify(repeated)).not.toContain(KEY);
  });

  it("distinguishes an empty shelf from failure and skips book sampling", async () => {
    const fetcher = mockSuccess(true);
    const result = await (await post(KEY)).json();
    expect(result.attempt.success).toBe(true);
    expect(result.attempt.sampledBooks).toBe(0);
    expect(result.attempt.checks[0].counts["书架可见条目"]).toBe(0);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("rejects missing/malformed keys and cross-origin requests without upstream requests", async () => {
    const fetcher = mockSuccess();
    expect((await post()).status).toBe(400);
    expect((await post("bad\nkey")).status).toBe(400);
    expect((await POST(new Request("http://test/api", { method: "POST", headers: { origin: "https://evil.test" }, body: "{}" }))).status).toBe(403);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("counts albums and the article entry, not the internal bookCount", async () => {
    const fetcher = mockSuccess(true);
    fetcher.mockImplementationOnce(async () => Response.json({ books: [], albums: [{ albumInfo: {} }], mp: { id: 1 }, bookCount: 500 }));
    const result = await (await post(KEY)).json();
    expect(result.attempt.checks[0].counts["书架可见条目"]).toBe(2);
  });

  it("treats upgrade_info as a non-blocking notice and never echoes its instructions", async () => {
    // Since protocol 1.0.6 the notice ships alongside normal business data;
    // diagnostics must keep validating that data instead of pausing.
    const fetcher = vi.fn(async (_url: string, init: RequestInit) => {
      const body = JSON.parse(init.body as string);
      return Response.json({ upgrade_info: { message: KEY, latest_version: "9.9.9" }, books: [], albums: [], mp: {} });
    });
    vi.stubGlobal("fetch", fetcher);
    const result = await (await post(KEY)).json();
    expect(result.attempt.checks[0].state).toBe("ok");
    expect(result.attempt.checks[0].counts["书架可见条目"]).toBe(0);
    expect(JSON.stringify(result)).not.toContain(KEY);
  });

  it("reports a timeout separately from authentication and bounds the full run", async () => {
    const controller = new AbortController();
    controller.abort();
    const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(controller.signal);
    const fetcher = vi.fn(async () => { throw new Error(KEY); });
    vi.stubGlobal("fetch", fetcher);
    const result = await (await post(KEY)).json();
    expect(timeout).toHaveBeenCalledWith(45_000);
    expect(timeout).toHaveBeenCalledWith(8_000);
    expect(result.attempt.checks[0].state).toBe("timeout");
    expect(result.attempt.auth).toBe("unknown");
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it.each(["not json", JSON.stringify({ books: [], albums: [] }) + "x" ])("sanitizes malformed JSON", async (body) => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(body)));
    const result = await (await post(KEY)).json();
    expect(result.attempt.checks[0].state).toBe("response");
    expect(result.saved).toBe(false);
  });

  it("does not follow redirects and blocks overlapping runs", async () => {
    let release!: (response: Response) => void;
    const waiting = new Promise<Response>((resolve) => { release = resolve; });
    const fetcher = vi.fn(async (_url: string, _init: RequestInit) => waiting);
    vi.stubGlobal("fetch", fetcher);
    const first = post(KEY);
    await vi.waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1));
    expect((await post(KEY)).status).toBe(409);
    release(new Response(null, { status: 302, headers: { Location: "https://untrusted.test" } }));
    const result = await (await first).json();
    expect(result.saved).toBe(false);
    expect(result.attempt.checks[0].state).toBe("service");
    expect(fetcher.mock.calls.every(([url, init]) => url === "https://i.weread.qq.com/api/agent/gateway" && init.redirect === "error")).toBe(true);
  });
});
