import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import dayjs from "dayjs";
import { dailyRel } from "@/lib/vault/daily";
import { VaultStore } from "@/lib/vault/store";
import { GET, POST, PUT } from "@/app/api/notes/route";
import { readGoalJournal, writeGoalJournal } from "@/lib/goals/journal";

let vaultDir: string;

const today = dayjs().format("YYYY-MM-DD");
const yesterday = dayjs().subtract(1, "day").format("YYYY-MM-DD");

beforeEach(async () => {
  vaultDir = await mkdtemp(path.join(tmpdir(), "notes-api-vault-"));
  process.env.VAULT_PATH = vaultDir;
});

afterEach(async () => {
  delete process.env.VAULT_PATH;
  await rm(vaultDir, { recursive: true, force: true });
});

async function getNotes(date: string): Promise<string> {
  const res = await GET(new Request(`http://test/api/notes?date=${date}`));
  expect(res.status).toBe(200);
  const body = (await res.json()) as { date: string; notes: string };
  return body.notes;
}

function postNote(payload: unknown) {
  return POST(
    new Request("http://test/api/notes", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    })
  );
}

function putNotes(payload: unknown) {
  return PUT(new Request("http://test/api/notes", {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  }));
}

describe("PUT whole visible notes", () => {
  it("saves template answers while retaining automatic goal and event metadata", async () => {
    const store = new VaultStore(vaultDir);
    const goalRel = "Personal/Goals/2026/exercise.md";
    await store.createIfMissing(goalRel, "---\ntitle: Exercise\n---\n");
    await writeGoalJournal(store, { action: "create", goalRel, date: today, operationId: "one", text: "Walked", measurements: [], eventId: "e_12345678" });
    const originalNotes = await getNotes(today);
    const text = `### My answer\nA good day\n\n${originalNotes}`;
    expect((await putNotes({ date: today, text, originalNotes })).status).toBe(200);
    expect(await getNotes(today)).toBe(text);
    expect((await readGoalJournal(store, goalRel)).entries[0]).toMatchObject({ text: "Walked", eventId: "e_12345678", editable: true });
    expect((await putNotes({ date: today, text: `${text}\n<!-- workasis:event:e_abcdefgh -->`, originalNotes: text })).status).toBe(400);
    expect((await putNotes({ date: today, text: `${text}\n<!-- workasis:event:e_12345678 -->`, originalNotes: text })).status).toBe(400);
  });

  it("replaces rather than appends, and POST still appends afterwards", async () => {
    await postNote({ date: today, text: "Original" });
    const response = await putNotes({ date: today, text: "Edited", originalNotes: "Original" });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ date: today, notes: "Edited" });
    expect(await getNotes(today)).toBe("Edited");
    await postNote({ date: today, text: "Later" });
    expect(await getNotes(today)).toBe("Edited\nLater");
  });

  it("replaces only marker-owned notes and preserves surrounding handwritten prose", async () => {
    const prefix = '---\n# keep comment\nhabits: { walk: true }\ncustom: "untouched"\n---\n\n# Diary\n\n<!-- workasis:media:start -->\nPlan\n<!-- workasis:media:end -->\n\n## 生活小记\n';
    const suffix = '## 复盘\nKeep this\n\n## Other\nUnchanged\n';
    const store = new VaultStore(vaultDir);
    await store.updateText(dailyRel(today), () => `${prefix}\nManual before\n<!-- workasis:notes:start -->\nApp note\n<!-- workasis:notes:end -->\nManual after\n\n${suffix}`);
    const originalNotes = await getNotes(today);
    expect(originalNotes).toBe("App note");
    expect((await putNotes({ date: today, text: "All edited", originalNotes })).status).toBe(200);
    expect(await getNotes(today)).toBe("All edited");
    const raw = await store.readFile(dailyRel(today));
    expect(raw.startsWith(prefix)).toBe(true);
    expect(raw.endsWith(suffix)).toBe(true);
    expect(raw).toContain("Manual before");
    expect(raw).toContain("Manual after");
    expect(raw).not.toContain("App note");
  });

  it("edits marked notes and retains ### template headings without consuming the next level-one section", async () => {
    const store = new VaultStore(vaultDir);
    await store.updateText(dailyRel(today), () => "## Renamed\n<!-- workasis:notes:start -->\nHandwritten\n### Prompt\nAnswer\n<!-- workasis:notes:end -->\n\n# Next\nKeep\n");
    expect(await getNotes(today)).toBe("Handwritten\n### Prompt\nAnswer");
    const text = "### Gratitude\nA good day\n\n### Tomorrow\n- Take a walk";
    expect((await putNotes({ date: today, text, originalNotes: "Handwritten\n### Prompt\nAnswer" })).status).toBe(200);
    expect(await getNotes(today)).toBe(text);
    expect((await store.readFile(dailyRel(today))).endsWith("# Next\nKeep\n")).toBe(true);
  });

  it("clears the entire visible section", async () => {
    await postNote({ date: today, text: "Remove me" });
    expect((await putNotes({ date: today, text: "", originalNotes: "Remove me" })).status).toBe(200);
    expect(await getNotes(today)).toBe("");
    await postNote({ date: today, text: "Fresh" });
    expect(await getNotes(today)).toBe("Fresh");
  });

  it("returns 409 for stale notes without overwriting the file", async () => {
    await postNote({ date: today, text: "Original" });
    await postNote({ date: today, text: "Newer" });
    const store = new VaultStore(vaultDir);
    const before = await store.readFile(dailyRel(today));
    expect((await putNotes({ date: today, text: "Stale edit", originalNotes: "Original" })).status).toBe(409);
    expect(await store.readFile(dailyRel(today))).toBe(before);
  });

  it("checks conflicts inside the queue so only one concurrent edit wins", async () => {
    await postNote({ date: today, text: "Original" });
    const responses = await Promise.all([
      putNotes({ date: today, text: "First", originalNotes: "Original" }),
      putNotes({ date: today, text: "Second", originalNotes: "Original" }),
    ]);
    expect(responses.map((response) => response.status).sort()).toEqual([200, 409]);
    const winner = await responses.find((response) => response.status === 200)!.json();
    expect(await getNotes(today)).toBe(winner.notes);
  });

  it("creates a missing day safely", async () => {
    const store = new VaultStore(vaultDir);
    expect((await putNotes({ date: today, text: "New notes", originalNotes: "" })).status).toBe(200);
    expect(await getNotes(today)).toBe("New notes");
    expect(await store.readFile(dailyRel(today))).toContain("<!-- workasis:notes:start -->");
  });

  it.each(["", "## 生活小记\nManual", "<!-- workasis:notes:start -->\nUnclosed"])("returns a recoverable conflict for missing markers: %j", async (before) => {
    const store = new VaultStore(vaultDir);
    await store.updateText(dailyRel(today), () => before);
    const response = await putNotes({ date: today, text: "New notes", originalNotes: "" });
    expect(response.status).toBe(409);
    expect((await response.json()).error).toContain("workasis:notes");
    expect(await store.readFile(dailyRel(today))).toBe(before);
  });

  it("does not insert a missing section when the expected notes are nonempty", async () => {
    const store = new VaultStore(vaultDir);
    const before = "## Other\nKeep";
    await store.updateText(dailyRel(today), () => before);
    expect((await putNotes({ date: today, text: "Edit", originalNotes: "Deleted elsewhere" })).status).toBe(409);
    expect(await store.readFile(dailyRel(today))).toBe(before);
  });

  it.each(["# Heading", "Text\n## Heading", "  ## Indented", "##", "<!-- workasis:notes:end -->", "<!--workasis:media:start-->"])("rejects section-breaking text: %j", async (text) => {
    await postNote({ date: today, text: "Original" });
    expect((await putNotes({ date: today, text, originalNotes: "Original" })).status).toBe(400);
    expect(await getNotes(today)).toBe("Original");
  });

  it.each([null, [], {}, { date: "bad", text: "", originalNotes: "" }, { date: today, text: 1, originalNotes: "" }, { date: today, text: "" }, { date: today, text: "", originalNotes: null }].map((payload) => ({ payload })))("rejects invalid payload: $payload", async ({ payload }) => {
    expect((await putNotes(payload)).status).toBe(400);
  });

  it("rejects malformed JSON", async () => {
    expect((await PUT(new Request("http://test/api/notes", { method: "PUT", body: "{" }))).status).toBe(400);
  });
});

describe("小记 API", () => {
  it("POST 追加后 GET 返回全部小记，且落盘当日笔记", async () => {
    expect((await postNote({ date: today, text: "第一条" })).status).toBe(200);
    expect((await postNote({ date: today, text: "第二条" })).status).toBe(200);

    const notes = await getNotes(today);
    expect(notes).toContain("第一条");
    expect(notes).toContain("第二条");

    const raw = await readFile(
      path.join(vaultDir, dailyRel(today)),
      "utf8"
    );
    expect(raw).toContain("第一条");
    expect(raw).toContain("## 生活小记");
  });

  it("date 支持昨天（补记）：落在昨日笔记，今日为空", async () => {
    expect((await postNote({ date: yesterday, text: "补记昨天" })).status).toBe(
      200
    );
    expect(await getNotes(yesterday)).toContain("补记昨天");
    expect(await getNotes(today)).toBe("");

    const raw = await readFile(
      path.join(vaultDir, dailyRel(yesterday)),
      "utf8"
    );
    expect(raw).toContain("补记昨天");
  });

  it("非法参数返回 400", async () => {
    expect((await postNote({ date: today, text: "  " })).status).toBe(400);
    expect((await postNote({ date: "2026/09/08", text: "x" })).status).toBe(
      400
    );
    expect((await postNote({ text: "缺 date" })).status).toBe(400);
    expect(
      (await GET(new Request("http://test/api/notes?date=not-a-date"))).status
    ).toBe(400);
  });
});
