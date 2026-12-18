import { beforeEach, afterEach, expect, it } from "vitest";
import { mkdtemp, readFile, rm, writeFile, mkdir, access } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { VaultStore } from "@/lib/vault/store";
import { mutateTravel, readTravel, travelSummary } from "@/lib/travel/store";
let dir: string;
let store: VaultStore;
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "travel-"));
  store = new VaultStore(dir);
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});
it("persists visits, deduplicates retries and counts unique regions; actual dates outrank backfills and undated visits", async () => {
  await mutateTravel(store, {
    action: "add",
    operationId: "one",
    regionId: "CHN-1820",
    date: "2026-08-01",
    note: "West lake",
  });
  await mutateTravel(store, {
    action: "add",
    operationId: "one",
    regionId: "CHN-1820",
    date: "2026-08-01",
    note: "West lake",
  });
  await mutateTravel(store, {
    action: "add",
    operationId: "two",
    regionId: "CHN-1820",
    date: "2020-01-01",
  });
  await mutateTravel(store, {
    action: "add",
    operationId: "three",
    regionId: "USA-3521",
  });
  const state = await readTravel(new VaultStore(dir));
  expect(state.visits).toHaveLength(3);
  expect(travelSummary(state.visits)).toMatchObject({
    regions: 2,
    countries: 2,
    latest: { date: "2026-08-01" },
  });
  await mutateTravel(store, {
    action: "delete",
    operationId: "four",
    id: state.visits[0].id,
  });
  expect(travelSummary((await readTravel(store)).visits).regions).toBe(2);
  await mutateTravel(store, {
    action: "delete",
    operationId: "five",
    id: state.visits[1].id,
  });
  expect(travelSummary((await readTravel(store)).visits)).toMatchObject({
    regions: 1,
    latest: { date: "" },
  });
});

it("首次读取自动迁移旧 footprints.json:生成 md 与 .state.json,旧文件留 .bak", async () => {
  const legacy = {
    visits: [
      {
        id: "v-old-1",
        regionId: "CHN-1820",
        country: "CHN",
        date: "2024-05-01",
        note: "旧数据",
        recordedAt: "2024-05-02T00:00:00.000Z",
      },
    ],
    candidates: [],
    receipts: { "old-op": "{}" },
  };
  await mkdir(path.join(dir, "Personal/Travel"), { recursive: true });
  await writeFile(
    path.join(dir, "Personal/Travel/footprints.json"),
    JSON.stringify(legacy),
  );
  const state = await readTravel(store);
  expect(state.visits).toEqual([
    expect.objectContaining({
      id: "v-old-1",
      regionId: "CHN-1820",
      date: "2024-05-01",
      note: "旧数据",
      recordedAt: "2024-05-02T00:00:00.000Z",
    }),
  ]);
  expect(state.receipts).toMatchObject({ "old-op": "{}" });
  const md = await readFile(
    path.join(dir, "Personal/Travel/China/浙江省.md"),
    "utf8",
  );
  expect(md).toContain("regionId: CHN-1820");
  expect(md).toContain("## 2024-05-01 <!-- id:v-old-1 -->");
  expect(md).toContain("旧数据");
  // 旧文件改名留底,且迁移幂等(再读一次结果不变)
  await access(path.join(dir, "Personal/Travel/footprints.json.bak"));
  await expect(
    access(path.join(dir, "Personal/Travel/footprints.json")),
  ).rejects.toThrow();
  expect((await readTravel(store)).visits).toHaveLength(1);
});

it("手写的无 id 段落上地图并被修补;手写修改回忆即时生效", async () => {
  await mkdir(path.join(dir, "Personal/Travel/China"), { recursive: true });
  const rel = path.join(dir, "Personal/Travel/China/浙江省.md");
  await writeFile(
    rel,
    "---\nregionId: CHN-1820\ncountry: CHN\n---\n\n## 2026-09-01\n\n手写的回忆。\n",
  );
  const state = await readTravel(store);
  expect(state.visits).toHaveLength(1);
  expect(state.visits[0]).toMatchObject({
    regionId: "CHN-1820",
    date: "2026-09-01",
    note: "手写的回忆。",
    recordedAt: "",
  });
  expect(state.visits[0].id).not.toBe("");
  expect(await readFile(rel, "utf8")).toContain(
    `<!-- id:${state.visits[0].id} -->`,
  );
  // 用户继续手改正文,读取跟随
  await writeFile(
    rel,
    `---\nregionId: CHN-1820\ncountry: CHN\n---\n\n## 2026-09-01 <!-- id:${state.visits[0].id} -->\n\n改过的回忆。\n`,
  );
  expect((await readTravel(store)).visits[0].note).toBe("改过的回忆。");
});

it("regionId 不在目录里的文件跳过;坏文件不影响其他数据", async () => {
  await mkdir(path.join(dir, "Personal/Travel/Nowhere"), { recursive: true });
  await writeFile(
    path.join(dir, "Personal/Travel/Nowhere/未知.md"),
    "---\nregionId: XXX-0000\ncountry: XXX\n---\n\n## 2026-01-01 <!-- id:x1 -->\n\n不应出现\n",
  );
  await writeFile(path.join(dir, "Personal/Travel/坏文件.md"), "没有 frontmatter");
  await mutateTravel(store, {
    action: "add",
    operationId: "ok",
    regionId: "CHN-1820",
    date: "2026-08-01",
  });
  const state = await readTravel(store);
  expect(state.visits).toHaveLength(1);
  expect(state.visits[0].regionId).toBe("CHN-1820");
});
