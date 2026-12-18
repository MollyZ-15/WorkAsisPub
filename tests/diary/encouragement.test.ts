import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import EncouragementCard from "@/components/dashboard/EncouragementCard";
import { DailyNotes } from "@/lib/vault/daily";
import { VaultStore } from "@/lib/vault/store";

let dir: string;
let store: VaultStore;
const today = "2026-09-09";

beforeEach(async () => {
  vi.stubGlobal("React", React);
  dir = await mkdtemp(path.join(tmpdir(), "encouragement-"));
  store = new VaultStore(dir);
});

afterEach(async () => {
  vi.unstubAllGlobals();
  await rm(dir, { recursive: true, force: true });
});

it("recognizes today's notes as a record without habits or goals", async () => {
  await new DailyNotes(store).appendNote(today, "A quiet walk after lunch.");

  const html = renderToStaticMarkup(
    await EncouragementCard({ store, db: path.join(dir, "index.db"), today }),
  );

  expect(html).not.toContain("今天还没有记录");
  expect(html).toContain("今天的小记已记录");
});

it("does not count another day's notes as today's record", async () => {
  await new DailyNotes(store).appendNote("2026-09-08", "Yesterday's walk.");
  await new DailyNotes(store).ensure(today);

  const html = renderToStaticMarkup(
    await EncouragementCard({ store, db: path.join(dir, "index.db"), today }),
  );

  expect(html).toContain("按自己的节奏来");
  expect(html).not.toContain("今天的小记已记录");
});

it("AI 开启时立即展示模板，生成文案不应让卡片保持空白", async () => {
  await new DailyNotes(store).appendNote(today, "A quiet walk after lunch.");

  const html = renderToStaticMarkup(
    await EncouragementCard({
      store,
      db: path.join(dir, "index.db"),
      today,
      aiOn: true,
    }),
  );

  expect(html).toContain("今天的小记已记录");
  expect(html).not.toContain("今天还没有记录");
  expect(html).not.toContain("animate-pulse"); // 流式渲染后不再用骨架占位
});

 it("does not turn unfinished check-ins into pressure in the fallback", async () => {
  await store.updateText("Personal/habits.json", () => JSON.stringify({ habits: [{ id: "h_sport001", name: "运动", freq: "daily" }] }));
  const html = renderToStaticMarkup(await EncouragementCard({ store, db: path.join(dir, "index.db"), today }));
  expect(html).not.toContain("还差");
  expect(html).not.toContain("补一项");
  expect(html).toContain("按自己的节奏来");
});
