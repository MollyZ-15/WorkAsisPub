import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdtemp, mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  MEETING_NOTES_DIR,
  RESEARCH_DIR,
  WORK_DIRECTORIES,
  WORK_SEED_FILES,
  WORK_V3_AGENTS,
  ensureWorkScaffold,
  meetingNoteRel,
  researchRel,
} from "@/lib/work/scaffold";
import { vaultAiFiles } from "@/lib/vault/ai-setup";

let root: string;

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "work-scaffold-"));
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

/** 目录树快照：每个条目的相对路径 + 类型 (+ 文件内容)。 */
async function snapshot(dir: string, base = dir): Promise<string[]> {
  const out: string[] = [];
  for (const entry of (await readdir(dir, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
    const abs = path.join(dir, entry.name);
    const rel = path.relative(base, abs);
    if (entry.isDirectory()) {
      out.push(`dir  ${rel}`);
      out.push(...(await snapshot(abs, base)));
    } else {
      out.push(`file ${rel} ${JSON.stringify(await readFile(abs, "utf8"))}`);
    }
  }
  return out;
}

async function mtimeOf(rel: string): Promise<number> {
  return (await stat(path.join(root, rel))).mtimeMs;
}

describe("ensureWorkScaffold", () => {
  it("本地镜像可初始化工作骨架", async () => {
    vi.stubEnv("VAULT_MIRROR_MODE", "1");
    await expect(ensureWorkScaffold(root)).resolves.toEqual({
      ready: true,
      error: null,
    });
    for (const directory of WORK_DIRECTORIES) {
      expect((await stat(path.join(root, directory))).isDirectory()).toBe(true);
    }
  });

  it("建出全部骨架目录", async () => {
    await expect(ensureWorkScaffold(root)).resolves.toEqual({ ready: true, error: null });
    for (const directory of WORK_DIRECTORIES) {
      expect((await stat(path.join(root, directory))).isDirectory(), directory).toBe(true);
    }
  });

  it("附件跟着笔记走：Work 的图留在 Work，生活的图留在 Personal", async () => {
    await ensureWorkScaffold(root);
    const config = JSON.parse(await readFile(path.join(root, ".obsidian/app.json"), "utf8"));
    // "./assets" 是 Obsidian 的「当前文件夹下的子目录」，随笔记所在目录落盘
    expect(config.attachmentFolderPath).toBe("./assets");
  });

  it("只在用户没设过附件目录时写,既有配置原样保留", async () => {
    await mkdir(path.join(root, ".obsidian"), { recursive: true });
    await writeFile(path.join(root, ".obsidian/app.json"), JSON.stringify({ promptDelete: false }));
    await ensureWorkScaffold(root);
    const config = JSON.parse(await readFile(path.join(root, ".obsidian/app.json"), "utf8"));
    expect(config).toEqual({ promptDelete: false, attachmentFolderPath: "./assets" });

    const decided = await mkdtemp(path.join(tmpdir(), "work-scaffold-decided-"));
    try {
      await mkdir(path.join(decided, ".obsidian"), { recursive: true });
      await writeFile(path.join(decided, ".obsidian/app.json"), JSON.stringify({ attachmentFolderPath: "/" }));
      await ensureWorkScaffold(decided);
      expect(JSON.parse(await readFile(path.join(decided, ".obsidian/app.json"), "utf8")))
        .toEqual({ attachmentFolderPath: "/" });
    } finally { await rm(decided, { recursive: true, force: true }); }
  });

  it("连续执行两次,第二次后目录内容与第一次完全一致", async () => {
    await ensureWorkScaffold(root);
    const first = await snapshot(root);
    await ensureWorkScaffold(root);
    expect(await snapshot(root)).toEqual(first);
  });

  it("既有用户文件的内容与修改时间都不变,不改名不移动不删除", async () => {
    await mkdir(path.join(root, "Work/raw/03-资料"), { recursive: true });
    await mkdir(path.join(root, "Personal"), { recursive: true });
    await writeFile(path.join(root, "Work/raw/03-资料/已有.md"), "用户自己的资料\n");
    await writeFile(path.join(root, "Personal/habits.json"), "{}\n");
    await writeFile(path.join(root, "Work/notes.md"), "自定义笔记\n");
    const before = {
      material: await mtimeOf("Work/raw/03-资料/已有.md"),
      habits: await mtimeOf("Personal/habits.json"),
      notes: await mtimeOf("Work/notes.md"),
    };

    await ensureWorkScaffold(root);

    expect(await readFile(path.join(root, "Work/raw/03-资料/已有.md"), "utf8")).toBe("用户自己的资料\n");
    expect(await readFile(path.join(root, "Personal/habits.json"), "utf8")).toBe("{}\n");
    expect(await readFile(path.join(root, "Work/notes.md"), "utf8")).toBe("自定义笔记\n");
    expect(await mtimeOf("Work/raw/03-资料/已有.md")).toBe(before.material);
    expect(await mtimeOf("Personal/habits.json")).toBe(before.habits);
    expect(await mtimeOf("Work/notes.md")).toBe(before.notes);
  });
});

describe("规则文档播种", () => {
  it("缺失时写入初版", async () => {
    await ensureWorkScaffold(root);
    for (const [name, content] of Object.entries(WORK_SEED_FILES)) {
      expect(await readFile(path.join(root, "Work", name), "utf8")).toBe(content);
    }
  });

  it("已被用户改过时不再覆盖", async () => {
    await mkdir(path.join(root, "Work"), { recursive: true });
    await writeFile(path.join(root, "Work/AGENTS.md"), "我自己改过的规则\n");
    await ensureWorkScaffold(root);
    expect(await readFile(path.join(root, "Work/AGENTS.md"), "utf8")).toBe("我自己改过的规则\n");
    // schema.md 缺失,照常播种
    expect(await readFile(path.join(root, "Work/schema.md"), "utf8")).toBe(WORK_SEED_FILES["schema.md"]);
  });

  it("替换流程的可替换清单不含工作区路径", () => {
    expect(Object.keys(vaultAiFiles)).toHaveLength(4);
    expect(Object.keys(vaultAiFiles).filter((rel) => rel === "Work" || rel.startsWith("Work/"))).toEqual([]);
  });
});

describe("散料分组路径", () => {
  it("会议纪要按年 + 月两级", () => {
    expect(meetingNoteRel("2026-09-18", "2026-09-18-主题.md")).toBe(
      `${MEETING_NOTES_DIR}/2026/09/2026-09-18-主题.md`,
    );
    expect(meetingNoteRel("2026-01-05", "x.md")).toBe(`${MEETING_NOTES_DIR}/2026/01/x.md`);
  });

  it("文献调研只到年,不再多一层月份", () => {
    expect(researchRel("2026", "调研.md")).toBe(`${RESEARCH_DIR}/2026/调研.md`);
    // 年份之后直接是文件名,中间没有月份层——与会议纪要的区别就在这里
    expect(researchRel("2026", "调研.md")).not.toMatch(/\/2026\/\d{2}\//);
  });

  it("日期或年份形态不对时报错", () => {
    expect(() => meetingNoteRel("2026-9-18", "x.md")).toThrow(/YYYY-MM-DD/);
    expect(() => meetingNoteRel("20260918", "x.md")).toThrow(/YYYY-MM-DD/);
    expect(() => researchRel("26", "x.md")).toThrow(/YYYY/);
  });
});

describe("同步边界", () => {
  it("骨架含缓存目录", () => {
    expect(WORK_DIRECTORIES).toContain("Work/.cache");
  });
});


it("creates empty optional performance/award directories without adding private material or overwriting edits", async () => {
  await ensureWorkScaffold(root);
  for(const rel of ["Work/绩效","Work/各种获奖"]) expect(await readdir(path.join(root,rel))).toEqual([]);
  await writeFile(path.join(root,"Work/AGENTS.md"),WORK_V3_AGENTS);
  await writeFile(path.join(root,"Work/绩效/自评.md"),"已有自评");
  expect((await ensureWorkScaffold(root)).ready).toBe(true);
  expect(await readFile(path.join(root,"Work/AGENTS.md"),"utf8")).toContain("绩效及获奖资料");
  expect(await readFile(path.join(root,".workasis/Work-AGENTS.v3.bak"),"utf8")).toBe(WORK_V3_AGENTS);
  expect(await readFile(path.join(root,"Work/绩效/自评.md"),"utf8")).toBe("已有自评");
});
