import { afterEach, beforeEach, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { GET, POST } from "@/app/api/goals/journal/route";
import { VaultStore } from "@/lib/vault/store";
import { GET as getGoal } from "@/app/api/goals/[title]/route";
import { previewLibraryProgress, confirmLibraryProgress } from "@/lib/library/progress";

let root: string;
const goalRel = "Personal/Goals/2026/actual.md";
const payload = { action: "create", goalRel, date: "2026-09-14", operationId: "api", text: "note", measurements: [] };
const post = (body: unknown) => POST(new Request("http://test/api/goals/journal", { method: "POST", body: JSON.stringify(body) }));
const get = (suffix = "") => GET(new Request(`http://test/api/goals/journal?goal=${encodeURIComponent(goalRel)}${suffix}`));
beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "journal-api-"));
  process.env.VAULT_PATH = root;
  await new VaultStore(root).createIfMissing(goalRel, "---\ntitle: Display\n---\n");
});
afterEach(async () => { delete process.env.VAULT_PATH; await rm(root, { recursive: true, force: true }); });
it("paginates handwritten notes separately from complete automatic source records", async () => {
  const store = new VaultStore(root);
  await store.updateText(goalRel, () => "---\nmetric: {source: library, target: 12}\n---\n");
  for (let i = 1; i <= 3; i++) {
    await store.updateText(`Personal/Library/Book ${i}.md`, () => `---\nstatus: done\nfinished: 2026-09-0${i}\n---\n`);
    await post({ ...payload, operationId: `mixed-${i}`, date: `2026-09-0${i}` });
  }
  await confirmLibraryProgress(store, (await previewLibraryProgress(store, goalRel)).token);
  const first = await (await get("&limit=4")).json(), last = await (await get("&limit=4&offset=4")).json();
  expect(first.entries).toHaveLength(3); expect(last.entries).toHaveLength(0);
  expect(first.nextOffset).toBeNull();
  const entries = [...first.entries, ...last.entries];
  expect(new Set(entries.map(e => e.blockId)).size).toBe(3);
  expect(entries.map(e => e.date)).toEqual(["2026-09-03", "2026-09-02", "2026-09-01"]);
  expect(first.sourceRecords).toHaveLength(3);
  expect(first.sourceRecords.every((e: { automatic: { href: string } }) => e.automatic.href.startsWith("/library/"))).toBe(true);
});

it("accepts date and association corrections with a stable source URL and exact retry", async () => {
  await post(payload);
  const entry = (await (await get()).json()).entries[0];
  const edit = { ...payload, action: "edit", operationId: "edit-api", blockId: entry.blockId, snapshot: entry.snapshot, targetDate: "2026-09-13", targetGoalRel: "" };
  expect((await post(edit)).status).toBe(200);
  expect((await post(edit)).status).toBe(200);
  expect((await post({ ...edit, text: "stale" })).status).toBe(409);
  expect((await (await get()).json()).entries).toEqual([]);
  const corrected = (await (await GET(new Request("http://test/api/goals/journal?from=2026-09-13&to=2026-09-13"))).json()).entries[0];
  expect(corrected.date).toBe("2026-09-13");
  expect(corrected.sourceHref).toBe(entry.sourceHref);
  expect(corrected.revisions).toHaveLength(1);
});

it("persists no-goal records and pages a date-scoped global journal four at a time", async () => {
  for (let i = 0; i < 5; i++) expect((await post({ ...payload, goalRel: "", operationId: `free-${i}` })).status).toBe(200);
  await post({ ...payload, operationId: "yesterday", date: "2026-09-13" });
  const request = (suffix = "") => GET(new Request(`http://test/api/goals/journal?from=2026-09-14&to=2026-09-14&limit=4${suffix}`));
  const first = await (await request()).json();
  expect(first.entries).toHaveLength(4);
  expect(first.nextOffset).toBe(4);
  const last = await (await request("&offset=4")).json();
  expect(last.entries).toHaveLength(1);
  expect(last.nextOffset).toBeNull();
  expect((await GET(new Request("http://test/api/goals/journal?from=bad"))).status).toBe(400);
});

it("reads back one canonical source with an Obsidian block URL and paginates", async () => {
  expect((await post(payload)).status).toBe(200);
  expect((await post(payload)).status).toBe(200);
  const data = await (await get("&limit=1")).json();
  expect(data.entries).toHaveLength(1);
  expect(data.entries[0].sourceHref).toContain("obsidian://open?");
  expect(decodeURIComponent(data.entries[0].sourceHref)).toContain("#^wa-note-api");
  expect(data.nextOffset).toBeNull();
  await post({ ...payload, operationId: "api-two" });
  expect((await (await get("&limit=1")).json()).nextOffset).toBe(1);
  expect((await (await get("&limit=1&offset=1")).json()).entries).toHaveLength(1);
});

it("returns validation/conflict errors and does not leak data after switching vaults", async () => {
  expect((await post(null)).status).toBe(400);
  expect((await post({ ...payload, measurements: [{ name: "x", value: "1", unit: "" }] })).status).toBe(400);
  expect((await get("&limit=-1")).status).toBe(400);
  await post(payload);
  expect((await post({ ...payload, text: "changed retry" })).status).toBe(409);
  process.env.VAULT_PATH = path.join(root, "another-vault");
  expect((await get()).status).toBe(404);
});

it("opens the standalone detail by display title while returning the actual file identity", async () => {
  process.env.DATABASE_PATH = path.join(root, "index.db");
  try {
    const response = await getGoal(new Request("http://test/api/goals/Display?year=2026"), { params: Promise.resolve({ title: "Display" }) });
    expect(response.status).toBe(200);
    expect((await response.json()).goal.rel).toBe(goalRel);
  } finally { delete process.env.DATABASE_PATH; }
});
