import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { VaultStore } from "@/lib/vault/store";
import {
  readTaskbook,
  mutateTaskbook,
  TaskbookDataError,
} from "@/lib/taskbook/store";
import type { PlanOrigin, TaskPlan } from "@/lib/taskbook/types";

let dir: string;
let store: VaultStore;
const now = "2026-09-11T12:00:00Z";
const plan = (id: string, extra: Partial<TaskPlan> = {}): TaskPlan => ({
  id,
  goal: null,
  parentId: null,
  title: `计划 ${id}`,
  notes: "",
  schedule: { precision: "none" },
  state: "todo",
  ...extra,
});

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "taskbook-remove-"));
  store = new VaultStore(dir);
});
afterEach(() => rm(dir, { recursive: true, force: true }));

async function create(p: TaskPlan) {
  const snap = await readTaskbook(store);
  return mutateTaskbook(
    store,
    { operationId: `create-${p.id}`, expectedEtag: snap.etag, command: { kind: "create", plan: p } },
    now,
  );
}

describe("remove 命令", () => {
  it("删除单条无子项计划", async () => {
    const created = await create(plan("a"));
    const removed = await mutateTaskbook(
      store,
      { operationId: "rm-a", expectedEtag: created.etag, command: { kind: "remove", id: "a" } },
      now,
    );
    expect(removed.document.plans).toEqual([]);
    expect((await readTaskbook(store)).document.plans).toEqual([]);
  });

  it("receipt 幂等重放:重复同一 operationId 不重复删除也不报错", async () => {
    const created = await create(plan("a"));
    const input = { operationId: "rm-a", expectedEtag: created.etag, command: { kind: "remove" as const, id: "a" } };
    const first = await mutateTaskbook(store, input, now);
    const replay = await mutateTaskbook(store, { ...input, expectedEtag: "stale" }, now);
    expect(replay.etag).toBe(first.etag);
    expect(replay.document.plans).toEqual([]);
  });

  it("有子项时拒绝删除", async () => {
    const parent = await create(plan("p"));
    const withChild = await mutateTaskbook(
      store,
      { operationId: "create-c", expectedEtag: parent.etag, command: { kind: "create", plan: plan("c", { parentId: "p" }) } },
      now,
    );
    await expect(
      mutateTaskbook(store, { operationId: "rm-p", expectedEtag: withChild.etag, command: { kind: "remove", id: "p" } }, now),
    ).rejects.toBeInstanceOf(TaskbookDataError);
    expect((await readTaskbook(store)).document.plans).toHaveLength(2);
  });

  it("删除不存在的 id 报错", async () => {
    const snap = await readTaskbook(store);
    await expect(
      mutateTaskbook(store, { operationId: "rm-x", expectedEtag: snap.etag, command: { kind: "remove", id: "x" } }, now),
    ).rejects.toBeInstanceOf(TaskbookDataError);
  });
});

describe("origin 扩展", () => {
  it("origin apple 通过校验并可往返", async () => {
    const created = await create(plan("a", { origin: "apple" }));
    expect(created.document.plans[0].origin).toBe("apple");
  });

  it.each(["quick", "unscheduled", "ai", "pack"] as PlanOrigin[])("旧 origin %s 不受影响", async (origin) => {
    const created = await create(plan(`a-${origin}`, { origin }));
    expect(created.document.plans[0].origin).toBe(origin);
  });

  it("未知 origin 仍被拒绝", async () => {
    await expect(create(plan("a", { origin: "bogus" as PlanOrigin }))).rejects.toBeInstanceOf(TaskbookDataError);
  });
});
