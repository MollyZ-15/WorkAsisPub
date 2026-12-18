import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { VaultStore } from "@/lib/vault/store";
import { readHabitDefs, upsertHabitDef, deleteHabitDef } from "@/lib/habits/definitions";

let dir: string;
let store: VaultStore;
it("accepts expected display defaults for absent legacy definition fields", async () => {
  await store.updateText("Personal/habits.json", () => JSON.stringify([{ id: "h_read0001", name: "read" }]));
  await expect(upsertHabitDef(store, { id: "h_read0001", name: "read", icon: "book", freq: 3, promptForNote: false }, {
    mustExist: true, operationId: "defaults", expected: { icon: "circle-check", freq: "daily", promptForNote: true },
  })).resolves.toMatchObject({ created: false });
});
it("replays acknowledged edits without reverting later edits and rejects stale expected fields", async () => {
  const { id } = await upsertHabitDef(store, { name: "read", icon: "old" });
  const def = { id, name: "read", icon: "first" };
  const options = { mustExist: true, operationId: "edit-1", expected: { icon: "old" } };
  await upsertHabitDef(store, def, options);
  await upsertHabitDef(store, { id, name: "read", icon: "later" });
  await upsertHabitDef(new VaultStore(dir), def, options);
  expect((await readHabitDefs(store))[0].icon).toBe("later");
  await expect(upsertHabitDef(store, def, { ...options, operationId: "edit-2" })).rejects.toThrow(/changed/i);
  await expect(upsertHabitDef(store, { ...def, icon: "different" }, options)).rejects.toThrow(/payload/i);
});

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "habit-defs-"));
  store = new VaultStore(dir);
});

afterEach(() => rm(dir, { recursive: true, force: true }));

it("switches schedule modes without losing unrelated definition fields", async () => {
  const { id } = await upsertHabitDef(store, { name: "scheduled", freq: 3, icon: "book" });
  await upsertHabitDef(store, { id, name: "scheduled", monthdays: [31, 1, 31] });
  expect((await readHabitDefs(store))[0]).toEqual({ id, name: "scheduled", monthdays: [1, 31], icon: "book", promptForNote: false });
  await upsertHabitDef(store, { id, name: "scheduled", weekdays: [4, 0, 4] });
  expect((await readHabitDefs(store))[0]).toMatchObject({ weekdays: [0, 4] });
  expect((await readHabitDefs(store))[0]).not.toHaveProperty("monthdays");
  await upsertHabitDef(store, { id, name: "scheduled", freq: { type: "monthly", count: 2 } });
  expect((await readHabitDefs(store))[0]).not.toHaveProperty("weekdays");
  await upsertHabitDef(store, { id, name: "scheduled", monthdays: [15] });
  await upsertHabitDef(store, { id, name: "scheduled", monthdays: [] });
  expect((await readHabitDefs(store))[0]).not.toHaveProperty("monthdays");
});

it.each([{ monthdays: [0] }, { monthdays: [32] }, { monthdays: [1.5] }, { monthdays: ["1"] }, { monthdays: null }, { monthdays: "15" }])("rejects invalid monthdays %j", async ({ monthdays }) => {
  // Exercise runtime validation at the persistence boundary.
  await expect(upsertHabitDef(store, { name: "invalid", monthdays } as never)).rejects.toThrow(/monthdays/);
});

it.each([
  { freq: "daily" as const, weekdays: [0] },
  { freq: 2, monthdays: [1] },
  { weekdays: [0], monthdays: [1] },
])("rejects ambiguous schedule input %j", async schedule => {
  await expect(upsertHabitDef(store, { name: "invalid", ...schedule })).rejects.toThrow(/schedule/i);
});

describe("upsertHabitDef", () => {
  it("新建习惯写入 habits.json,readHabitDefs 可读回全部字段", async () => {
    await upsertHabitDef(store, {
      name: "画画",
      icon: "palette",
      freq: { type: "weekly", count: 3 },
    });
    const defs = await readHabitDefs(store);
    expect(defs).toEqual([
      {
        id: expect.stringMatching(/^h_[A-Za-z0-9_-]{8}$/),
        name: "画画",
        icon: "palette",
        freq: { type: "weekly", count: 3 },
        promptForNote: false,
      },
    ]);
  });

  it("同名习惯更新而非重复;未提供的字段保持原值", async () => {
    const { id } = await upsertHabitDef(store, {
      name: "运动",
      icon: "dumbbell",
      freq: "daily",
    });
    await upsertHabitDef(store, {
      id,
      name: "运动",
      freq: { type: "weekly", count: 4 },
    });
    const defs = await readHabitDefs(store);
    expect(defs).toHaveLength(1);
    expect(defs[0].freq).toEqual({ type: "weekly", count: 4 });
    expect(defs[0].icon).toBe("dumbbell");
  });

  it("新建不影响已有其他习惯", async () => {
    await upsertHabitDef(store, { name: "运动", freq: "daily" });
    await upsertHabitDef(store, { name: "阅读", freq: 3 });
    const defs = await readHabitDefs(store);
    expect(defs.map((d) => d.name)).toEqual(["运动", "阅读"]);
  });

  it("habits.json 损坏时拒绝写入", async () => {
    await store.updateText("Personal/habits.json", () => "{ broken json");
    await expect(upsertHabitDef(store, { name: "运动", freq: "daily" })).rejects.toThrow();
    expect(await store.readFile("Personal/habits.json")).toBe("{ broken json");
  });

  it("残留的 goal 键解析容忍:不报错、不读出、编辑不清除(迁移脚本负责)", async () => {
    await store.updateText("Personal/habits.json", () => JSON.stringify([{ id: "h_paint001", name: "画画", goal: "绘画10次" }]));
    const defs = await readHabitDefs(store);
    expect(defs[0]).toEqual({ id: "h_paint001", name: "画画" });
    await upsertHabitDef(store, { id: "h_paint001", name: "画画", icon: "palette" });
    const raw = JSON.parse(await store.readFile("Personal/habits.json"));
    expect(raw[0].goal).toBe("绘画10次");
    expect(raw[0].icon).toBe("palette");
  });

  it("归档与恢复:archived 仅在 true 时落盘,false 取消归档", async () => {
    const { id } = await upsertHabitDef(store, { name: "运动", freq: "daily" });
    await upsertHabitDef(store, { id, name: "运动", archived: true });
    let defs = await readHabitDefs(store);
    expect(defs[0].archived).toBe(true);

    await upsertHabitDef(store, { id, name: "运动", archived: false });
    defs = await readHabitDefs(store);
    expect(defs[0].archived).toBeUndefined();
    // habits.json 里也不留 archived 字段
    const raw = await store.readFile("Personal/habits.json");
    expect(raw).not.toContain("archived");
  });
});

it.each([true, false])("preserves container, unknown fields and absent legacy prompt (%s)", async array => {
  const habits = [{ id: "h_old00001", name: "old", freq: { type: "weekly", count: 2, custom: 9 }, extra: "keep", quantity: "words" }];
  await store.updateText("Personal/habits.json", () => JSON.stringify(array ? habits : { habits, custom: "keep" }));
  await upsertHabitDef(store, { id: "h_old00001", name: "old", icon: "book" });
  const data = JSON.parse(await store.readFile("Personal/habits.json"));
  expect(Array.isArray(data)).toBe(array);
  expect((array ? data : data.habits)[0]).toEqual({ ...habits[0], icon: "book" });
  if (!array) expect(data.custom).toBe("keep");
});
it("creation retries return the same result without overwriting later edits", async () => {
  const def = { name: "new", icon: "book" };
  const options = { create: true, operationId: "one" };
  const result = await upsertHabitDef(store, def, options);
  expect(result).toEqual({ id: expect.stringMatching(/^h_[A-Za-z0-9_-]{8}$/), name: "new", created: true });
  await upsertHabitDef(store, { id: result.id, name: "new", icon: "star" });
  expect(await upsertHabitDef(new VaultStore(dir), def, options)).toEqual(result);
  expect((await readHabitDefs(store))[0].icon).toBe("star");
  await expect(upsertHabitDef(store, def, { ...options, operationId: "other" })).rejects.toThrow();
  await expect(upsertHabitDef(store, { ...def, icon: "changed" }, options)).rejects.toThrow();
});
it.each(["", "{}", '{"habits":[{"name":"a"},{"name":"a"}]}'])("rejects malformed definitions %s", async raw => {
  await store.updateText("Personal/habits.json", () => raw);
  await expect(readHabitDefs(store)).rejects.toThrow();
  await expect(deleteHabitDef(store, "a")).rejects.toThrow();
  expect(await store.readFile("Personal/habits.json")).toBe(raw);
});

describe("deleteHabitDef", () => {
  it("retains the deleted definition without changing other habits", async () => {
    const { id } = await upsertHabitDef(store, { name: "运动", freq: "daily" });
    await upsertHabitDef(store, { name: "阅读", freq: 3 });
    await deleteHabitDef(store, id);
    const defs = await readHabitDefs(store);
    expect(defs.map((d) => d.name)).toEqual(["运动", "阅读"]);
    expect(defs[0]).toMatchObject({ id, deleted: true, freq: "daily" });
  });

  it("删除不存在的习惯是 no-op", async () => {
    await upsertHabitDef(store, { name: "运动" });
    await deleteHabitDef(store, "不存在");
    expect(await readHabitDefs(store)).toHaveLength(1);
  });
});

it("retains metadata and receipts, permits name reuse but never revives a deleted identity", async () => {
  const input = { name: "reuse", icon: "book" };
  const created = await upsertHabitDef(store, input, { operationId: "create" });
  const edit = { id: created.id, name: "reuse", archived: true };
  await upsertHabitDef(store, edit, { operationId: "edit" });
  await store.updateText("Personal/habits.json", raw => {
    const doc = JSON.parse(raw); doc.custom = 1; doc.habits[0].unknown = { keep: true }; return JSON.stringify(doc);
  });
  await deleteHabitDef(store, created.id);
  const raw = await store.readFile("Personal/habits.json");
  await deleteHabitDef(store, created.id);
  expect(await store.readFile("Personal/habits.json")).toBe(raw);
  expect(JSON.parse(raw)).toMatchObject({ custom: 1, habits: [{ deleted: true, unknown: { keep: true }, workasis_create_operation: { id: "create" }, workasis_edit_operations: { edit: expect.any(String) } }] });
  const replacement = await upsertHabitDef(store, input);
  expect(replacement.id).not.toBe(created.id);
  expect(await upsertHabitDef(store, input, { operationId: "create" })).toEqual(created);
  await upsertHabitDef(store, edit, { operationId: "edit" });
  await expect(upsertHabitDef(store, { ...edit, archived: false })).rejects.toThrow(/deleted/i);
  expect((await readHabitDefs(store)).find(d => d.id === created.id)).toMatchObject({ deleted: true, archived: true });
});
