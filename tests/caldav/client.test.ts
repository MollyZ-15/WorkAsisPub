import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildEvent, patchEventFields } from "@/lib/caldav/ical";
import { CaldavError, createCaldavClient, type CaldavClient, type CaldavCollection } from "@/lib/caldav/client";
import { startFakeCaldav, type FakeCaldavServer } from "./fake-caldav";

let server: FakeCaldavServer;

beforeEach(async () => {
  server = await startFakeCaldav();
});

afterEach(async () => {
  await server.close();
});

function connect(): Promise<CaldavClient> {
  return createCaldavClient({
    username: server.username,
    appPassword: server.password,
    fetchImpl: server.fetchImpl,
  });
}

async function collectionOf(kind: "event" | "todo", name: string): Promise<CaldavCollection> {
  const client = await connect();
  const collections = await client.listCollections();
  const found = collections.find((c) => c.kind === kind && c.displayName === name);
  if (!found) throw new Error(`fake 中不存在集合 ${name}`);
  return found;
}

describe("集合发现", () => {
  it("只列出事件日历,带 ctag/syncToken", async () => {
    const client = await connect();
    const collections = await client.listCollections();
    expect(collections.map((c) => `${c.displayName}:${c.kind}`).sort()).toEqual([
      "家庭:event",
      "工作:event",
    ]);
    for (const c of collections) {
      expect(c.url).toMatch(/^https:\/\/caldav\.icloud\.com\/123456789\/calendars\//);
      expect(c.ctag).toBeTruthy();
      expect(c.syncToken).toBeTruthy();
    }
  });

  it("集合未声明 components 时不探测提醒,只接受明确声明 VEVENT 的日历", async () => {
    server.calendar("reminders")!.components = [];
    server.calendar("work")!.components = [];
    const client = await connect();
    const collections = await client.listCollections();
    expect(collections.find((c) => c.displayName === "提醒事项")).toBeUndefined();
    expect(collections.find((c) => c.displayName === "工作")).toBeUndefined();
    expect(collections.find((c) => c.displayName === "家庭")?.kind).toBe("event");
    expect(server.requests.some((r) => r.method === "REPORT")).toBe(false);
  });

  it("请求携带 Basic 鉴权头", async () => {
    const client = await connect();
    await client.listCollections();
    const expected = `Basic ${Buffer.from(`${server.username}:${server.password}`).toString("base64")}`;
    expect(server.requests.length).toBeGreaterThan(0);
    expect(server.requests.every((r) => r.authorization === expected)).toBe(true);
  });
});

describe("fetchEvents", () => {
  it("展开每日重复事件为按天实例,应用改期覆盖,实例 href 为 href#recurrenceId", async () => {
    const client = await connect();
    const work = await collectionOf("event", "工作");
    const items = await client.fetchEvents(work, "2026-09-07", "2026-09-13");
    const sorted = [...items].sort((a, b) =>
      `${a.startDate} ${a.startTime ?? ""} ${a.href}`.localeCompare(`${b.startDate} ${b.startTime ?? ""} ${b.href}`),
    );

    const dentist = sorted.filter((i) => i.uid === "dentist-1");
    expect(dentist).toHaveLength(1);
    expect(dentist[0].startDate).toBe("2026-09-12");
    expect(dentist[0].startTime).toBe("10:00");
    expect(dentist[0].recurrenceId).toBeNull();

    const standup = sorted.filter((i) => i.uid === "standup-1");
    // 9/7~9/13 共 7 天,其中 9/9 被改期实例覆盖(14:00)
    expect(standup).toHaveLength(7);
    const byRecId = new Map(standup.map((i) => [i.recurrenceId, i]));
    for (const day of ["07", "08", "10", "11", "12", "13"]) {
      const inst = byRecId.get(`2026-09-${day}`);
      expect(inst, `缺 9/${day} 实例`).toBeTruthy();
      expect(inst!.startTime).toBe("09:30");
      expect(inst!.href).toBe(`https://caldav.icloud.com/123456789/calendars/work/standup.ics#2026-09-${day}`);
      expect(inst!.title).toBe("每日站会");
    }
    const moved = byRecId.get("2026-09-09");
    expect(moved).toBeTruthy();
    expect(moved!.startTime).toBe("14:00");
    expect(moved!.title).toBe("每日站会(改期)");
    expect(moved!.href).toBe("https://caldav.icloud.com/123456789/calendars/work/standup.ics#2026-09-09");

    expect(items.every((i) => i.kind === "event")).toBe(true);
    expect(items).toHaveLength(8);
  });

  it("范围外的日子不产生实例", async () => {
    const client = await connect();
    const work = await collectionOf("event", "工作");
    const items = await client.fetchEvents(work, "2026-09-11", "2026-09-12");
    const standupDates = items.filter((i) => i.uid === "standup-1").map((i) => i.startDate);
    expect(standupDates.sort()).toEqual(["2026-09-11", "2026-09-12"]);
  });

  it("todo 集合上调用报 protocol 错误", async () => {
    const client = await connect();
    const todos = { ...(await collectionOf("event", "工作")), kind: "todo" as const };
    await expect(client.fetchEvents(todos, "2026-09-07", "2026-09-13")).rejects.toMatchObject({
      name: "CaldavError",
      kind: "protocol",
    });
  });
});

describe("创建/更新/删除", () => {
  it("rejects creation into a persisted reminder collection without sending a write", async () => {
    const client = await connect();
    const collection: CaldavCollection = {
      url: "https://caldav.icloud.com/123456789/calendars/reminders/",
      displayName: "Legacy reminders",
      kind: "todo",
      ctag: null,
      syncToken: null,
    };
    const before = server.getObject("reminders", "buy-milk.ics");
    const ics = buildEvent({ uid: "new-1", title: "Event", notes: "", date: "2026-09-10", startTime: "15:00", durationMinutes: 30 });
    await expect(client.createObject(collection, ics, "new-1")).rejects.toMatchObject({
      name: "CaldavError",
      kind: "protocol",
    });
    expect(server.requests.filter((r) => r.method === "PUT" || r.method === "DELETE")).toEqual([]);
    expect(server.getObject("reminders", "new-1.ics")).toBeUndefined();
    expect(server.getObject("reminders", "buy-milk.ics")).toEqual(before);
  });

  it("createObject 写入服务器并可在后续拉取中出现", async () => {
    const client = await connect();
    const work = await collectionOf("event", "工作");
    const ics = buildEvent({ uid: "new-1", title: "新事件", notes: "", date: "2026-09-10", startTime: "15:00", durationMinutes: 30 });
    const created = await client.createObject(work, ics, "new-1");
    expect(created.href).toBe("https://caldav.icloud.com/123456789/calendars/work/new-1.ics");
    expect(created.etag).toBeTruthy();
    expect(server.getObject("work", "new-1.ics")?.ics).toContain("SUMMARY:新事件");
    const items = await client.fetchEvents(work, "2026-09-10", "2026-09-10");
    expect(items.some((i) => i.uid === "new-1" && i.startTime === "15:00")).toBe(true);
  });

  it("updateObject 用 If-Match 更新并返回新 etag;过期 etag 得 412 conflict", async () => {
    const client = await connect();
    const work = await collectionOf("event", "工作");
    const events = await client.fetchEvents(work, "2026-09-12", "2026-09-12");
    const milk = events.find((i) => i.uid === "dentist-1")!;
    const patched = patchEventFields(server.getObject("work", "dentist.ics")!.ics, { title: "更新事件" });
    const newEtag = await client.updateObject(milk.href, patched, milk.etag);
    expect(newEtag).toBeTruthy();
    expect(newEtag).not.toBe(milk.etag);
    expect(server.getObject("work", "dentist.ics")!.ics).toContain("SUMMARY:更新事件");
    await expect(client.updateObject(milk.href, patched, milk.etag)).rejects.toMatchObject({
      name: "CaldavError",
      kind: "conflict",
    });
  });

  it("deleteObject 删除对象;过期 etag 得 412 conflict", async () => {
    const client = await connect();
    const work = await collectionOf("event", "工作");
    const before = await client.fetchEvents(work, "2026-09-12", "2026-09-12");
    const dentist = before.find((i) => i.uid === "dentist-1")!;
    await expect(client.deleteObject(dentist.href, "\"etag-stale\"")).rejects.toMatchObject({
      name: "CaldavError",
      kind: "conflict",
    });
    await client.deleteObject(dentist.href, dentist.etag);
    expect(server.getObject("work", "dentist.ics")).toBeUndefined();
    const after = await client.fetchEvents(work, "2026-09-12", "2026-09-12");
    expect(after.some((i) => i.uid === "dentist-1")).toBe(false);
  });
});

describe("错误映射", () => {
  it("401 → auth", async () => {
    await expect(
      createCaldavClient({ username: server.username, appPassword: "wrong-password", fetchImpl: server.fetchImpl }),
    ).rejects.toMatchObject({ name: "CaldavError", kind: "auth" });
  });

  it("重定向到非 Apple 域 → protocol,且不跟随", async () => {
    server.redirectRootTo = "https://evil.example.com/";
    await expect(connect()).rejects.toMatchObject({ name: "CaldavError", kind: "protocol" });
  });

  it("服务器挂起 → 20s 超时(测试注入较短超时)→ network", async () => {
    server.hang = true;
    await expect(
      createCaldavClient({
        username: server.username,
        appPassword: server.password,
        fetchImpl: server.fetchImpl,
        timeoutMs: 300,
      }),
    ).rejects.toMatchObject({ name: "CaldavError", kind: "network" });
  });

  it("CaldavError 是 Error 子类且带 kind", () => {
    const err = new CaldavError("conflict", "x");
    expect(err).toBeInstanceOf(Error);
    expect(err.kind).toBe("conflict");
  });
});
