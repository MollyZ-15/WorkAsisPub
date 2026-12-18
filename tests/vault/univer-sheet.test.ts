import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { extractWorkbook, parseUniverEmbed, readUniverTable } from "@/lib/vault/univer-sheet";
import { GET } from "@/app/api/vault/sheet/route";

const workbook = {
  id: "wb1",
  sheetOrder: ["s1", "s2"],
  sheets: {
    s1: {
      id: "s1",
      name: "Sheet1",
      rowCount: 8,
      columnCount: 11,
      cellData: {
        0: {
          0: { v: "年份", s: "hdr" },
          1: { v: "攒钱目标", s: "blue" },
        },
        1: {
          0: { v: 2026 },
          1: { v: 1300000, s: "money", f: "=SUM(B3:B4)" },
        },
        2: {
          0: { v: "占比" },
          1: { v: 0.856, s: "pct" },
        },
        4: {
          0: { v: "合计", s: "hdr" },
        },
      },
      mergeData: [
        { startRow: 4, startColumn: 0, endRow: 5, endColumn: 1 },
      ],
      colData: { 2: { hd: 1 } },
      rowData: { 3: { hd: 1 } },
    },
    s2: {
      id: "s2",
      name: "Sheet:2",
      cellData: { 0: { 0: { v: "备查" } } },
    },
  },
  styles: {
    hdr: { bl: 1, bg: { rgb: "#F2F2F2" }, ht: 2 },
    blue: { bg: { rgb: "rgb(202,237,251)" }, cl: { rgb: "rgb(0,0,0)" } },
    money: { n: { pattern: "#,##0" } },
    pct: { n: { pattern: "0.0%" } },
  },
};

const file = (data: unknown = workbook) =>
  `---\nuniver: 1\n---\n\n\`\`\`sheet\n${JSON.stringify(data)}\n\`\`\`\n\n### outgoingLinks\n- [[a]]\n`;

describe("parseUniverEmbed", () => {
  it("parses file, sheet and range with Chinese names", () => {
    expect(parseUniverEmbed("攒钱测算.univer#Sheet1|A1:K8")).toEqual({
      file: "攒钱测算.univer",
      sheet: "Sheet1",
      range: { startRow: 0, startCol: 0, endRow: 7, endCol: 10 },
    });
    expect(parseUniverEmbed("dir/表.univer.md#Sheet:2|B2")).toEqual({
      file: "dir/表.univer.md",
      sheet: "Sheet:2",
      range: { startRow: 1, startCol: 1, endRow: 1, endCol: 1 },
    });
    expect(parseUniverEmbed("表.univer")).toEqual({ file: "表.univer" });
  });

  it("rejects non-univer files and malformed ranges", () => {
    expect(parseUniverEmbed("photo.png")).toBeNull();
    expect(parseUniverEmbed("note.md")).toBeNull();
    expect(parseUniverEmbed("表.univer|not-a-range")).toBeNull();
    expect(parseUniverEmbed("表.univer|A1|B2")).toBeNull();
  });
});

describe("extractWorkbook", () => {
  it("reads the sheet code block and tolerates trailing sections", () => {
    expect(extractWorkbook(file()).sheets?.s1?.name).toBe("Sheet1");
  });

  it("accepts an untyped first code block", () => {
    const markdown = `\`\`\`\n${JSON.stringify(workbook)}\n\`\`\`\n`;
    expect(extractWorkbook(markdown).id).toBe("wb1");
  });

  it("fails clearly without workbook data", () => {
    expect(() => extractWorkbook("# 普通笔记\n\n\`\`\`js\nconst x = 1;\n\`\`\`\n"))
      .toThrowError(/工作簿数据/);
  });
});

describe("readUniverTable", () => {
  let tempDir: string;
  let vaultDir: string;

  beforeEach(async () => {
    tempDir = await mkdtemp(path.join(tmpdir(), "univer-sheet-"));
    vaultDir = path.join(tempDir, "vault");
    await mkdir(vaultDir);
    vi.stubEnv("VAULT_PATH", vaultDir);
    vi.stubEnv("APP_DB_PATH", path.join(tempDir, "app.db"));
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    await rm(tempDir, { recursive: true, force: true });
  });

  async function seed(rel: string, content = file()) {
    const target = path.join(vaultDir, rel);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, content);
  }

  it("renders cached formula results with styles, merges and hidden geometry", async () => {
    await seed("Personal/攒钱测算.univer");
    const ref = parseUniverEmbed("攒钱测算.univer#Sheet1|A1:K8")!;
    const table = await readUniverTable(ref, "Daily/2026/11/2026-11-18.md");

    expect(table.sheet).toBe("Sheet1");
    expect(table.rows).toHaveLength(8);
    expect(table.columns).toHaveLength(11);
    expect(table.rows[3].hidden).toBe(true);
    expect(table.columns[2].hidden).toBe(true);

    expect(table.cells[0][0]).toMatchObject({ text: "年份", style: { bold: true, align: "center", background: "#f2f2f2" } });
    // Sheet Plus 快照里的 rgb(r,g,b) 文本颜色也要转成 #rrggbb。
    expect(table.cells[0][1]).toMatchObject({ style: { background: "#caedfb", color: "#000000" } });
    // 公式单元格显示快照里缓存的计算结果,而不是公式本身。
    expect(table.cells[1][1]?.text).toBe("1300000");
    expect(table.cells[2][1]?.text).toBe("85.6%");

    expect(table.cells[4][0]).toMatchObject({ text: "合计", rowSpan: 2, colSpan: 2 });
    expect(table.cells[4][1]).toBeNull();
    expect(table.cells[5][0]).toBeNull();
  });

  it("uses the first sheet and whole used range when no range is given", async () => {
    await seed("表.univer");
    const table = await readUniverTable({ file: "表.univer" }, "");
    expect(table.rows.length + table.columns.length).toBeGreaterThan(0);
    expect(table.cells[1][0]?.text).toBe("2026");
  });

  it("selects sheets by name containing a colon", async () => {
    await seed("表.univer");
    const table = await readUniverTable({ file: "表.univer", sheet: "Sheet:2" }, "");
    expect(table.cells[0][0]?.text).toBe("备查");
  });

  it("rejects escaping paths and reports ambiguity", async () => {
    await seed("a/表.univer");
    await seed("b/表.univer");
    await expect(readUniverTable({ file: "表.univer" }, "")).rejects.toMatchObject({ status: 409 });
    await expect(readUniverTable({ file: "../../../etc/passwd.univer" }, "")).rejects.toMatchObject({ status: 403 });
    await expect(readUniverTable({ file: "缺失.univer" }, "")).rejects.toMatchObject({ status: 404 });
  });

  it("resolves note-relative paths before vault-wide basename search", async () => {
    await seed("Daily/2026/11/表.univer");
    const table = await readUniverTable({ file: "表.univer" }, "Daily/2026/11/2026-11-18.md");
    expect(table.sheet).toBe("Sheet1");
  });

  it("locates Sheet Plus double-extension files (.univer.md on disk)", async () => {
    await seed("Attached/Excel/攒钱测算.univer.md");
    const ref = parseUniverEmbed("攒钱测算.univer#Sheet1|A1:K8")!;
    const table = await readUniverTable(ref, "Personal/Notes/我要暴富/1KW攒钱计划.md");
    expect(table.sheet).toBe("Sheet1");
    expect(table.rows).toHaveLength(8);
    // 笔记同目录优先于全库 basename 搜索。
    await seed("Personal/Notes/我要暴富/攒钱测算.univer.md");
    const near = await readUniverTable(ref, "Personal/Notes/我要暴富/1KW攒钱计划.md");
    expect(near.sheet).toBe("Sheet1");
  });
});

describe("GET /api/vault/sheet", () => {
  let tempDir: string;
  let vaultDir: string;

  beforeEach(async () => {
    tempDir = await mkdtemp(path.join(tmpdir(), "univer-sheet-api-"));
    vaultDir = path.join(tempDir, "vault");
    await mkdir(path.join(vaultDir, "Daily/2026/11"), { recursive: true });
    await writeFile(path.join(vaultDir, "Daily/2026/11/攒钱测算.univer"), file());
    vi.stubEnv("VAULT_PATH", vaultDir);
    vi.stubEnv("APP_DB_PATH", path.join(tempDir, "app.db"));
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    await rm(tempDir, { recursive: true, force: true });
  });

  const get = (query: Record<string, string>) =>
    GET(new Request(`http://localhost/api/vault/sheet?${new URLSearchParams(query)}`));

  it("serves diary-context tables and rejects bad input", async () => {
    const ok = await get({ date: "2026-11-18", path: "攒钱测算.univer#Sheet1|A1:B2" });
    expect(ok.status).toBe(200);
    const body = await ok.json();
    expect(body.cells[1][1].text).toBe("1300000");
    expect(ok.headers.get("cache-control")).toContain("private");

    expect((await get({ date: "2026-02-30", path: "表.univer" })).status).toBe(400);
    expect((await get({ date: "2026-11-18", path: "note.md" })).status).toBe(400);
    expect((await get({ rel: "../outside.md", path: "表.univer" })).status).toBe(400);
    expect((await get({ id: "bad id!", domain: "life", path: "表.univer" })).status).toBe(400);
    expect((await get({ date: "2026-11-18", path: "缺失.univer" })).status).toBe(404);
  });

  it("accepts any vault markdown note as rel context (musings, knowledge pages)", async () => {
    const ok = await get({ rel: "Personal/Notes/我要暴富/1KW攒钱计划.md", path: "攒钱测算.univer" });
    expect(ok.status).toBe(200);
    expect((await get({ rel: "Personal/Notes/note.txt", path: "表.univer" })).status).toBe(400);
    expect((await get({ rel: "..\\evil.md", path: "表.univer" })).status).toBe(400);
  });
});
