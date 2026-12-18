import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { VaultStore } from "@/lib/vault/store";
import { readTaskbook } from "@/lib/taskbook/store";
import type { TaskPlan, TaskbookSnapshot } from "@/lib/taskbook/types";
import { openCaldavDb, upsertMapping } from "@/lib/caldav/mapping";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

const session = vi.hoisted(() => ({ authenticated: true }));
vi.mock("@/auth", () => ({
  auth: async () => (session.authenticated ? { user: { id: "owner" } } : null),
}));

const pushNow = vi.hoisted(() => vi.fn(async (_ids: string[]) => {}));
vi.mock("@/lib/caldav/push", () => ({ caldavPushNow: pushNow }));

let dir: string;
let store: VaultStore;
const rel = "Personal/Goals/2026/Test.md";
const goalId = "g_test0001";
const plan = (overrides: Partial<TaskPlan> = {}): TaskPlan => ({
  id: "parent",
  goal: { rel, id: goalId },
  parentId: null,
  title: "Outcome",
  notes: "",
  schedule: { precision: "none" },
  state: "todo",
  ...overrides,
});
const request = (body: unknown) =>
  new Request("http://test/api/taskbook", {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "Content-Type": "application/json" },
  });
beforeEach(async () => {
  session.authenticated = true;
  dir = await mkdtemp(path.join(tmpdir(), "taskbook-api-"));
  vi.stubEnv("VAULT_PATH", dir);
  store = new VaultStore(dir);
  await store.updateText(
    rel,
    () => `---\ntaskbook_policy: v1\ntaskbook_goal_id: ${goalId}\n---\n`,
  );
});
afterEach(async () => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  await rm(dir, { recursive: true, force: true });
});

describe("/api/taskbook", () => {
  it("completes and reopens branches durably without touching mapped Apple events", async () => {
    const { GET, POST } = await import("@/app/api/taskbook/route");
    vi.stubEnv("APP_DB_PATH", path.join(dir, "app.db"));
    let snapshot = await readTaskbook(store);
    for (const item of [plan(), plan({ id: "leaf", parentId: "parent" }), plan({ id: "event", parentId: "parent", origin: "apple" })]) {
      const response = await POST(request({ operationId: item.id, expectedEtag: snapshot.etag, command: { kind: "create", plan: item } }));
      expect(response.status).toBe(200);
      snapshot = await response.json();
    }
    const db = openCaldavDb(path.join(dir, "app.db"));
    upsertMapping(db, { planId: "event", collectionUrl: "https://example.test/calendar/", objectHref: "https://example.test/event.ics", uid: "event", etag: "e1", direction: "pulled", kind: "event", snapshotHash: "h", recurrenceId: null });
    db.close();
    const event = snapshot.document.plans[2];
    for (const kind of ["completeBranch", "reopenBranch"] as const) {
      const input = { operationId: kind, expectedEtag: snapshot.etag, command: { kind, id: "parent" } };
      const response = await POST(request(input));
      expect(response.status).toBe(200);
      snapshot = await response.json();
      expect(snapshot.document.plans.slice(0, 2).map(p => p.state)).toEqual(kind === "completeBranch" ? ["done", "done"] : ["todo", "todo"]);
      expect(snapshot.document.plans[2]).toEqual(event);
      expect(await (await GET(new Request("http://localhost/api/taskbook"))).json()).toEqual(snapshot);
      expect(await (await POST(request(input))).json()).toEqual(snapshot);
      expect((await POST(request({ ...input, operationId: `${kind}-stale` }))).status).toBe(409);
    }
    const response = await POST(request({ operationId: "remove", expectedEtag: snapshot.etag, command: { kind: "remove", id: "parent" } }));
    expect(response.status).toBe(422);
    expect(await readTaskbook(store)).toEqual({ document: snapshot.document, etag: snapshot.etag });
  });
  it("keeps pulled-event check-offs local: no immediate push for the event, normal plans still push", async () => {
    const { POST } = await import("@/app/api/taskbook/route");
    vi.stubEnv("APP_DB_PATH", path.join(dir, "app.db"));
    let snapshot = await readTaskbook(store);
    for (const item of [
      plan(),
      plan({ id: "leaf", parentId: "parent" }),
      plan({ id: "event", parentId: "parent", origin: "apple" }),
    ]) {
      const response = await POST(
        request({
          operationId: item.id,
          expectedEtag: snapshot.etag,
          command: { kind: "create", plan: item },
        }),
      );
      expect(response.status).toBe(200);
      snapshot = await response.json();
    }
    const db = openCaldavDb(path.join(dir, "app.db"));
    upsertMapping(db, {
      planId: "event",
      collectionUrl: "https://example.test/calendar/",
      objectHref: "https://example.test/event.ics",
      uid: "event",
      etag: "e1",
      direction: "pulled",
      kind: "event",
      snapshotHash: "h",
      recurrenceId: null,
    });
    db.close();
    pushNow.mockClear();
    const checkEvent = await POST(
      request({
        operationId: "check-event",
        expectedEtag: snapshot.etag,
        command: { kind: "state", id: "event", state: "done" },
      }),
    );
    expect(checkEvent.status).toBe(200);
    snapshot = await checkEvent.json();
    expect(snapshot.document.plans[2].state).toBe("done");
    expect(pushNow).not.toHaveBeenCalled();
    const checkNormal = await POST(
      request({
        operationId: "check-leaf",
        expectedEtag: snapshot.etag,
        command: { kind: "state", id: "leaf", state: "done" },
      }),
    );
    expect(checkNormal.status).toBe(200);
    expect(pushNow).toHaveBeenCalledWith(["leaf"]);
  });
  it("requires authentication for reads and writes", async () => {
    const { GET, POST } = await import("@/app/api/taskbook/route");
    session.authenticated = false;
    expect((await GET(new Request("http://localhost/api/taskbook"))).status).toBe(401);
    expect((await POST(request({}))).status).toBe(401);
    expect(await store.readTextIfExists("Personal/taskbook.json")).toBeNull();
  });
  it("returns an empty snapshot without creating a file", async () => {
    const { GET } = await import("@/app/api/taskbook/route");
    const response = await GET(new Request("http://localhost/api/taskbook"));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      document: {
        version: 1,
        plans: [],
        order: { categories: [], goals: {} },
        receipts: {},
      },
      appleSynced: [],
      appleEvents: [],
      eventTimes: {},
      etag: expect.any(String),
    });
    expect(await store.readTextIfExists("Personal/taskbook.json")).toBeNull();
  });
  it("creates parent and child, completes a leaf, and replays without overwriting later edits", async () => {
    const { GET, POST } = await import("@/app/api/taskbook/route");
    let snapshot: TaskbookSnapshot = await (await GET(new Request("http://localhost/api/taskbook"))).json();
    const create = {
      operationId: "create",
      expectedEtag: snapshot.etag,
      command: { kind: "create", plan: plan() },
    };
    expect((await POST(request(create))).status).toBe(200);
    snapshot = await (await GET(new Request("http://localhost/api/taskbook"))).json();
    const child = await POST(
      request({
        operationId: "child",
        expectedEtag: snapshot.etag,
        command: {
          kind: "create",
          plan: plan({ id: "child", parentId: "parent" }),
        },
      }),
    );
    expect(child.status).toBe(200);
    snapshot = await child.json();
    const complete = await POST(
      request({
        operationId: "done",
        expectedEtag: snapshot.etag,
        command: { kind: "state", id: "child", state: "done" },
      }),
    );
    expect(complete.status).toBe(200);
    snapshot = await complete.json();
    expect(snapshot.document.plans.map((p) => p.state)).toEqual([
      "done",
      "done",
    ]);
    const replay = await POST(request(create));
    expect(replay.status).toBe(200);
    expect(await replay.json()).toEqual(snapshot);
    expect(
      (
        await POST(
          request({
            ...create,
            command: {
              kind: "edit",
              id: "parent",
              patch: { title: "Changed" },
            },
          }),
        )
      ).status,
    ).toBe(409);
    expect(
      (await POST(request({ ...create, operationId: "stale" }))).status,
    ).toBe(409);
  });
  it.each([
    { goal: { rel: "Personal/Goals/2026/Missing.md" } },
    { goal: { rel, id: "g_other001" } },
    { goal: { rel } },
    { goal: { rel, id: goalId, disconnected: true } },
    { goal: { rel: "../secret.md" } },
    { parentId: "missing" },
    { schedule: { precision: "day", start: "2026-02-30", end: "2026-03-01" } },
  ] satisfies Partial<TaskPlan>[])(
    "rejects invalid create without writing: %j",
    async (overrides) => {
      const { POST } = await import("@/app/api/taskbook/route");
      const { etag } = await readTaskbook(store);
      expect(
        (
          await POST(
            request({
              operationId: "invalid",
              expectedEtag: etag,
              command: { kind: "create", plan: plan(overrides) },
            }),
          )
        ).status,
      ).toBe(422);
      expect(await store.readTextIfExists("Personal/taskbook.json")).toBeNull();
    },
  );
  it("rejects a new child when its existing parent's goal was replaced", async () => {
    const { POST } = await import("@/app/api/taskbook/route");
    const { etag } = await readTaskbook(store);
    const response = await POST(
      request({
        operationId: "parent",
        expectedEtag: etag,
        command: { kind: "create", plan: plan() },
      }),
    );
    const snapshot: TaskbookSnapshot = await response.json();
    await store.updateFrontmatter(rel, (data) => {
      data.taskbook_goal_id = "g_test0002";
    });
    expect(
      (
        await POST(
          request({
            operationId: "child",
            expectedEtag: snapshot.etag,
            command: {
              kind: "create",
              plan: plan({ id: "child", parentId: "parent" }),
            },
          }),
        )
      ).status,
    ).toBe(422);
    expect(await readTaskbook(store)).toEqual({ document: snapshot.document, etag: snapshot.etag });
  });
  it("accepts unlinked plans and legacy goal refs without IDs", async () => {
    const { POST } = await import("@/app/api/taskbook/route");
    await store.updateText(rel, () => "---\nstatus: active\n---\n");
    for (const [id, goal] of [
      ["legacy", { rel }],
      ["free", null],
    ] as const) {
      const { etag } = await readTaskbook(store);
      expect(
        (
          await POST(
            request({
              operationId: id,
              expectedEtag: etag,
              command: { kind: "create", plan: plan({ id, goal }) },
            }),
          )
        ).status,
      ).toBe(200);
    }
  });
  it("maps malformed JSON, invalid mutations and corrupt storage to 422", async () => {
    const { GET, POST } = await import("@/app/api/taskbook/route");
    expect(
      (
        await POST(
          new Request("http://test/api/taskbook", {
            method: "POST",
            body: "{",
          }),
        )
      ).status,
    ).toBe(422);
    for (const body of [null, {}, { command: { kind: "create", plan: null } }])
      expect((await POST(request(body))).status).toBe(422);
    await store.updateText("Personal/taskbook.json", () => "broken");
    expect((await GET(new Request("http://localhost/api/taskbook"))).status).toBe(422);
    expect(await store.readFile("Personal/taskbook.json")).toBe("broken");
  });
});

const client = vi.hoisted(() => ({
  snapshot: undefined as TaskbookSnapshot | undefined,
  revalidate: vi.fn(),
  refresh: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  usePathname: () => "/",  useRouter: () => ({ refresh: client.refresh }),
}));
vi.mock("swr", () => ({
  default: () => ({
    data: client.snapshot,
    error: undefined,
    isLoading: false,
  }),
  useSWRConfig: () => ({ mutate: client.revalidate }),
}));

describe("taskbook client", () => {
  it("retains the operation ID and etag across network retry and never installs POST snapshots", async () => {
    const { useTaskbook } = await import("@/lib/hooks/useTaskbook");
    client.snapshot = await readTaskbook(store);
    const bodies: unknown[] = [];
    const fetchMock = vi.fn(async (_url: unknown, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)));
      if (bodies.length === 1) throw new TypeError("connection lost");
      return Response.json({ ...client.snapshot, etag: "old-response" });
    });
    vi.stubGlobal("fetch", fetchMock);
    let hook!: ReturnType<typeof useTaskbook>;
    function Probe() {
      hook = useTaskbook();
      return null;
    }
    renderToStaticMarkup(createElement(Probe));
    const command = { kind: "create", plan: plan() } as const;
    await expect(hook.mutate(command)).rejects.toThrow("connection lost");
    await hook.mutate(command);
    expect(bodies[1]).toEqual(bodies[0]);
    expect(bodies[0]).toMatchObject({
      operationId: expect.any(String),
      expectedEtag: client.snapshot.etag,
      command,
    });
    expect(client.revalidate).toHaveBeenCalledWith(
      expect.any(Function),
      undefined,
      { revalidate: true, populateCache: false },
    );
    expect(client.refresh).toHaveBeenCalled();
    expect(hook.data?.etag).not.toBe("old-response");
  });
  it("refreshes related keys without matching unrelated API prefixes", async () => {
    const { refreshTaskbook } = await import("@/lib/hooks/refreshTaskbook");
    await refreshTaskbook(client.revalidate, client.refresh);
    const matches = client.revalidate.mock.calls[0][0] as (
      key: unknown,
    ) => boolean;
    for (const key of [
      "/api/taskbook",
      "/api/goals",
      "/api/goals/Test",
      "/api/goals/quota?month=2026-09",
      "/api/habits?date=2026-09-10",
      "/api/habits/Read?range=month",
      "/api/dashboard",
      "/api/achievements?preview=true",
    ])
      expect(matches(key), key).toBe(true);
    for (const key of [
      "/api/goals-extra",
      "/api/settings",
      null,
      ["/api/goals"],
    ])
      expect(matches(key)).toBe(false);
  });
});
