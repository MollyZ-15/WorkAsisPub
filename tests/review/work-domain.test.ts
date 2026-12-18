import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { VaultStore } from "@/lib/vault/store";
import { upsertHabitDef } from "@/lib/habits/definitions";
import { createGoal, upsertGoal } from "@/lib/goals/goals";
import { mutateTaskbook } from "@/lib/taskbook/store";
import { createEntityId } from "@/lib/identity";
import { gatherReviewData } from "@/lib/review/data";
import { readTemplate, templateRel } from "@/lib/review/template";
import { generateReview, reviewHistory, reviewStatus, confirmReview } from "@/lib/review/generate";
import { getDraft, saveDraft } from "@/lib/review/store";
import { renderDataBrief } from "@/lib/review/render";

let vaultDir: string;
let dataDir: string;
const WEEK = "2026-10-W2";
const TODAY = "2026-10-09";
const YEAR = 2026;

beforeEach(async () => {
  vaultDir = await mkdtemp(path.join(tmpdir(), "review-work-vault-"));
  dataDir = await mkdtemp(path.join(tmpdir(), "review-work-data-"));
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

const store = () => new VaultStore(vaultDir);
const indexDb = () => path.join(dataDir, "index.db");
const appDb = () => path.join(dataDir, "app.db");

async function seedWorkGoalAndPlan(title: string) {
  const rel = await createGoal(store(), { year: YEAR, title, status: "active", metric: { source: "plans" } }, "work");
  const goalId = (await import("@/lib/goals/goals")).parseGoal(rel, await store().readFile(rel)).taskbookGoalId;
  const snap = await (await import("@/lib/taskbook/store")).readTaskbook(store(), "work");
  await mutateTaskbook(store(), {
    operationId: crypto.randomUUID(),
    expectedEtag: snap.etag,
    command: {
      kind: "create",
      plan: {
        id: createEntityId("t"),
        goal: { rel, id: goalId },
        parentId: null,
        title: `${title}的任务`,
        notes: "",
        schedule: { precision: "day", start: "2026-10-09", end: "2026-10-09" },
        state: "todo",
      },
    },
  }, new Date().toISOString(), undefined, null, false, "work");
}

describe("work 域复盘数据采集(D4)", () => {
  it("habits/quantities/notes 段恒空,计划与目标只取 work 域", async () => {
    // life 侧放满数据:work 复盘里一点都不能见
    await upsertHabitDef(store(), { name: "早起", freq: "daily" });
    await upsertGoal(store(), { year: YEAR, title: "生活目标", status: "active" });
    await seedWorkGoalAndPlan("韧性看网");

    const data = await gatherReviewData(store(), indexDb(), WEEK, TODAY, "work");
    expect(data.habits).toEqual([]);
    expect(data.quantities).toEqual([]);
    expect(data.notes).toEqual([]);
    expect(data.goals.map((g) => g.title)).toEqual(["韧性看网"]);
    expect(data.plans).toEqual({ done: 0, total: 1 });
    // brief 里没有打卡/小记小节,生活目标不出现
    const brief = renderDataBrief(data);
    expect(brief).not.toContain("打卡");
    expect(brief).not.toContain("生活目标");
    expect(brief).toContain("计划完成");
  });
});

describe("work 域复盘模板(D8 prompt 隔离)", () => {
  it("work 用独立模板文件,种子不含打卡/小记", async () => {
    const tpl = await readTemplate(store(), "week", WEEK, "work");
    expect(templateRel("week", "work")).toBe("Templates/工作周复盘模板.md");
    expect(tpl).not.toContain("打卡");
    expect(tpl).not.toContain("小记");
    // life 模板不受影响
    expect(templateRel("week")).toBe("Templates/周复盘模板.md");
  });
});

describe("work 域复盘生命周期", () => {
  it("草稿键隔离:work 与 life 同周期互不影响", async () => {
    saveDraft(appDb(), WEEK, "week", "life 草稿");
    saveDraft(appDb(), `work:${WEEK}`, "week", "work 草稿");
    expect(getDraft(appDb(), WEEK)?.content).toBe("life 草稿");
    expect(getDraft(appDb(), `work:${WEEK}`)?.content).toBe("work 草稿");
    // 状态机按域读
    expect(await reviewStatus(store(), appDb(), WEEK)).toBe("draft");
    expect(await reviewStatus(store(), appDb(), WEEK, "work")).toBe("draft");
  });

  it("确认落盘进 Work/Reviews,life 历史不出现", async () => {
    await confirmReview(store(), appDb(), WEEK, "本周上线了 POC", "work");
    expect(await store().readTextIfExists(`Work/Reviews/2026/10/${WEEK}.md`)).toContain("POC");
    expect((await reviewHistory(store(), "work")).map((i) => i.id)).toEqual([WEEK]);
    expect((await reviewHistory(store(), "life")).map((i) => i.id)).toEqual([]);
  });

  it("work 生成初稿:模板 + work 数据,不落 life 草稿", async () => {
    await seedWorkGoalAndPlan("任职");
    const content = await generateReview(store(), indexDb(), appDb(), WEEK, TODAY, "work");
    expect(content).toContain("工作周复盘");
    expect(getDraft(appDb(), `work:${WEEK}`)?.content).toBe(content);
    expect(getDraft(appDb(), WEEK)).toBeNull();
  });
});
