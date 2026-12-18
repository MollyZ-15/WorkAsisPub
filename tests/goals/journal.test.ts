import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { VaultStore } from "@/lib/vault/store";
import { DAILY_SKELETON, DailyNotes, dailyRel, recordStreak } from "@/lib/vault/daily";
import { writeDiaryTemplate } from "@/lib/diary/template";
import { parseFrontmatter } from "@/lib/vault/frontmatter";
import { readGoalJournal, writeGoalJournal } from "@/lib/goals/journal";

let root: string, store: VaultStore;
const goalRel = "Personal/Goals/2026/exercise.md";
const date = "2026-09-14";
const input = { action: "create", goalRel, date, operationId: "one", text: "Feeling good", measurements: [{ name: "weight", value: 68.2, unit: "kg" }] };
beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "journal-"));
  store = new VaultStore(root);
  await store.createIfMissing(goalRel, "---\ntitle: Display name\nmetric: { source: manual }\nprogress: 42\n---\nLong notes\n");
});
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

it("persists unassociated measurements and edits with revision history without progress side effects", async () => {
  const goalBefore = await store.readFile(goalRel);
  await writeGoalJournal(store, { ...input, goalRel: "" });
  const first = (await readGoalJournal(store, "")).entries[0];
  expect(first.text).toBe("Feeling good");
  expect(first.targets).toEqual([]);
  expect(first.editable).toBe(true);
  expect((await readGoalJournal(store, goalRel)).entries).toEqual([]);
  const facts = parseFrontmatter(await store.readFile(dailyRel(date))).data;
  await writeGoalJournal(store, { ...input, goalRel: "", action: "edit", blockId: first.blockId, snapshot: first.snapshot, text: "Updated", measurements: [] });
  const edited = (await readGoalJournal(new VaultStore(root), "")).entries[0];
  expect(edited.text).toBe("Updated");
  expect(edited.revisions).toEqual([first.snapshot]);
  expect(edited.createdAt).toBe(first.createdAt);
  expect(parseFrontmatter(await store.readFile(dailyRel(date))).data).toEqual(facts);
  expect(await store.readFile(goalRel)).toBe(goalBefore);
  await expect(writeGoalJournal(store, { ...input, goalRel: "", action: "edit", blockId: first.blockId, snapshot: first.snapshot, text: "Stale" })).rejects.toThrow();
});

it("roundtrips a no-goal measurement-only record and preserves successive revision snapshots", async () => {
  await writeGoalJournal(store, { ...input, goalRel: undefined, text: "" });
  const first = (await readGoalJournal(store)).entries[0];
  expect(first.text).toBe("");
  expect(first.measurements).toEqual(input.measurements);
  await writeGoalJournal(store, { ...input, goalRel: "", action: "edit", blockId: first.blockId, snapshot: first.snapshot, text: "second" });
  const second = (await readGoalJournal(store)).entries[0];
  await writeGoalJournal(store, { ...input, goalRel: "", action: "edit", blockId: second.blockId, snapshot: second.snapshot, text: "third" });
  const third = (await readGoalJournal(store)).entries[0];
  expect(third.revisions).toHaveLength(2);
  expect(third.revisions[0]).toBe(first.snapshot);
  expect(third.revisions[1]).toContain("second");
  expect(third.revisions[1]).not.toContain("workasis:revision");
});

it("keeps the saved goal alias and revisions coherent after later goal title changes", async () => {
  await writeGoalJournal(store, input);
  const first = (await readGoalJournal(store, goalRel)).entries[0];
  await store.updateText(goalRel, () => "---\ntitle: Renamed\n---\n");
  await writeGoalJournal(store, { ...input, action: "edit", blockId: first.blockId, snapshot: first.snapshot, text: "changed" });
  const edited = (await readGoalJournal(store, goalRel)).entries[0];
  expect(edited.targets).toEqual([goalRel]);
  expect(edited.snapshot).toContain("|Display name]]");
  expect(edited.revisions).toEqual([first.snapshot]);
});

it("leaves persisted notes untouched on write failure and supports a safe retry", async () => {
  await writeGoalJournal(store, input);
  const before = await store.readFile(dailyRel(date));
  const entry = (await readGoalJournal(store, goalRel)).entries[0];
  const edit = { ...input, action: "edit", blockId: entry.blockId, snapshot: entry.snapshot, text: "retry" };
  const failure = vi.spyOn(store, "updateTextAsync").mockRejectedValueOnce(new Error("disk unavailable"));
  await expect(writeGoalJournal(store, edit)).rejects.toThrow("disk unavailable");
  failure.mockRestore();
  expect(await store.readFile(dailyRel(date))).toBe(before);
  await writeGoalJournal(store, edit);
  expect((await readGoalJournal(store, goalRel)).entries[0].revisions).toEqual([entry.snapshot]);
});

it("deduplicates shared records globally and enforces date bounds and edit scope", async () => {
  const other = "Personal/Goals/2026/other.md";
  await store.createIfMissing(other, "---\ntitle: Other\n---\n");
  await writeGoalJournal(store, { ...input, text: "Shared [[Personal/Goals/2026/other]]" });
  await writeGoalJournal(store, { ...input, goalRel: "", operationId: "free", date: "2026-09-13" });
  expect((await readGoalJournal(store, "")).entries).toHaveLength(2);
  const filtered = await readGoalJournal(store, "", { from: date, to: date });
  expect(filtered.entries).toHaveLength(1);
  expect(filtered.series[0].points).toHaveLength(1);
  const entry = filtered.entries[0];
  await expect(writeGoalJournal(store, { ...input, goalRel: "", action: "edit", blockId: entry.blockId, snapshot: entry.snapshot })).rejects.toThrow();
  await writeGoalJournal(store, { ...input, action: "edit", blockId: entry.blockId, snapshot: entry.snapshot, text: "Shared edit" });
  expect((await readGoalJournal(store, other)).entries[0].revisions).toEqual([entry.snapshot]);
  await expect(readGoalJournal(store, "", { from: "2026-02-30" })).rejects.toThrow();
  await expect(readGoalJournal(store, "", { from: date, to: "2026-09-01" })).rejects.toThrow();
});

it("writes automatic records without seeding the diary template", async () => {
  await writeDiaryTemplate(store, "### My prompt\n\nWrite here\n");
  await writeGoalJournal(store, input);
  await writeDiaryTemplate(store, "### Changed template\n");
  await writeGoalJournal(store, { ...input, operationId: "two", text: "Second" });
  const { notes } = await new DailyNotes(store).readDay(date);
  expect(notes).toMatch(/^### 自动记录\n\n- Feeling good/);
  expect(notes.match(/### 自动记录/g)).toHaveLength(1);
  expect(notes).not.toContain("My prompt");
  expect(notes).not.toContain("Changed template");
  expect(notes.indexOf("Second")).toBeGreaterThan(notes.indexOf("Feeling good"));
});

it("preserves handwritten diary content before adding automatic records", async () => {
  const daily = new DailyNotes(store);
  await daily.replaceNotes(date, "### My day\n\nKeep my writing", "");
  await writeGoalJournal(store, input);
  expect((await daily.readDay(date)).notes).toMatch(/^### My day\n\nKeep my writing\n\n### 自动记录\n\n- Feeling good/);
});

it("appends within an existing automatic section without consuming later diary sections", async () => {
  const daily = new DailyNotes(store);
  await daily.replaceNotes(date, "### 自动记录\n\n### Tomorrow\nKeep this", "");
  await writeGoalJournal(store, input);
  await writeGoalJournal(store, { ...input, operationId: "two", text: "Second" });
  const { notes } = await daily.readDay(date);
  expect(notes.match(/### 自动记录/g)).toHaveLength(1);
  expect(notes.indexOf("Second")).toBeLessThan(notes.indexOf("### Tomorrow"));
  expect(notes).toContain("### Tomorrow\nKeep this");
});

it("shows plain text and edits measurements without leaking links or changing quantity facts", async () => {
  await writeGoalJournal(store, input);
  let entry = (await readGoalJournal(store, goalRel)).entries[0];
  expect(entry.text).toBe("Feeling good");
  expect(entry.excerpt).not.toMatch(/\[\[|\^wa-note-/);
  await writeGoalJournal(store, { ...input, action: "edit", blockId: entry.blockId, snapshot: entry.snapshot, text: entry.text, measurements: [] });
  entry = (await readGoalJournal(store, goalRel)).entries[0];
  expect(entry.measurements).toEqual([]);
  expect(entry.text).toBe("Feeling good");
  expect(parseFrontmatter(await store.readFile(dailyRel(date))).data.quantities).toEqual({});
});

it("hides goal metadata but preserves ordinary wiki links and other goal associations through measurement edits", async () => {
  const other = "Personal/Goals/2026/other.md";
  await store.createIfMissing(other, "---\n---\n");
  await store.createIfMissing("People/Friend.md", "Friend");
  await writeGoalJournal(store, { ...input, text: "With [[People/Friend]] [[Personal/Goals/2026/other]]" });
  const entry = (await readGoalJournal(store, goalRel)).entries[0];
  expect(entry.text).toBe("With [[People/Friend]]");
  await writeGoalJournal(store, { ...input, action: "edit", blockId: entry.blockId, snapshot: entry.snapshot, text: entry.text, measurements: [] });
  expect((await readGoalJournal(store, other)).entries).toHaveLength(1);
  expect((await readGoalJournal(store, goalRel)).entries[0].text).toBe("With [[People/Friend]]");
});

it("retains a linked event reference through note editing without changing the event fact", async () => {
  await writeGoalJournal(store, { ...input, eventId: "e_12345678" });
  let entry = (await readGoalJournal(store, goalRel)).entries[0];
  expect(entry.eventId).toBe("e_12345678");
  expect(entry.text).not.toContain("workasis:event");
  await writeGoalJournal(store, { ...input, action: "edit", blockId: entry.blockId, snapshot: entry.snapshot, text: "Edited note" });
  entry = (await readGoalJournal(store, goalRel)).entries[0];
  expect(entry.eventId).toBe("e_12345678");
  expect(entry.text).toContain("Edited note");
});

it("lists the latest same-day note first while measurements remain chronological", async () => {
  await writeGoalJournal(store, input);
  await writeGoalJournal(store, { ...input, operationId: "second", text: "Latest", measurements: [{ name: "weight", unit: "kg", value: 69 }] });
  const result = await readGoalJournal(store, goalRel);
  expect(result.entries[0].text).toContain("Latest");
  expect(result.series[0].points.map(p => p.value)).toEqual([68.2, 69]);
  for (const point of result.series[0].points) {
    expect(point.text).toBe(result.entries.find(entry => entry.source === point.source && entry.start === point.start)?.text);
  }
});

it("persists creation time without exposing it as note text or changing it on replay/edit", async () => {
  await writeGoalJournal(store, input);
  const first = (await readGoalJournal(store, goalRel)).entries[0];
  expect(first.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  await writeGoalJournal(store, input);
  await writeGoalJournal(store, { ...input, action: "edit", blockId: first.blockId, snapshot: first.snapshot, text: "Edited" });
  const edited = (await readGoalJournal(store, goalRel)).entries[0];
  expect(edited.createdAt).toBe(first.createdAt);
  expect(edited.text).toBe("Edited");
});

it("writes a canonical independent item once on concurrent retry, preserving all unrelated bytes and progress", async () => {
  const before = DAILY_SKELETON.replace("habits: {}", "habits: { h_exercise: true }").replace("## 复盘", "## 复盘\nHandwritten");
  await store.createIfMissing(dailyRel(date), before);
  const goalBefore = await store.readFile(goalRel);
  await Promise.all([writeGoalJournal(store, input), writeGoalJournal(new VaultStore(root), input)]);
  const raw = await store.readFile(dailyRel(date));
  const createdAt = (await readGoalJournal(store, goalRel)).entries[0].createdAt;
  const item = `- Feeling good [[Personal/Goals/2026/exercise|Display name]]\n  weight:: 68.2 kg\n  ^wa-note-one\n  <!-- workasis:created:${createdAt} -->`;
  expect(raw).toBe(before.replace("<!-- workasis:notes:start -->\n", `<!-- workasis:notes:start -->\n\n### 自动记录\n\n${item}\n\n`));
  await writeGoalJournal(store, { ...input, operationId: "two", text: "Second" });
  expect((await readGoalJournal(store, goalRel)).entries).toHaveLength(2);
  expect(await store.readFile(goalRel)).toBe(goalBefore);
  await expect(writeGoalJournal(store, { ...input, text: "Changed retry" })).rejects.toThrow();
});

it("rejects missing goals, missing markers, empty input and future dates without creating records", async () => {
  await expect(writeGoalJournal(store, { ...input, text: " ", measurements: [] })).rejects.toThrow();
  await expect(writeGoalJournal(store, { ...input, date: "2999-01-01" })).rejects.toThrow();
  await store.createIfMissing(dailyRel(date), "Handwritten only");
  await expect(writeGoalJournal(store, input)).rejects.toThrow(/标记/);
  expect(await store.readFile(dailyRel(date))).toBe("Handwritten only");
  await store.deleteFile(goalRel);
  await expect(writeGoalJournal(store, input)).rejects.toThrow(/目标/);
});

it("keeps multiline composer text in one safe list item even when it contains Markdown structure", async () => {
  await writeGoalJournal(store, { ...input, text: "First\n\n- second\n```\ncode sample\n```\n# heading" });
  const entries = (await readGoalJournal(store, goalRel)).entries;
  expect(entries).toHaveLength(1);
  expect(entries[0].editable).toBe(true);
  expect(entries[0].measurements).toEqual(input.measurements);
  await writeGoalJournal(store, { ...input, action: "edit", blockId: entries[0].blockId, snapshot: entries[0].snapshot, text: entries[0].text });
  expect((await readGoalJournal(store, goalRel)).entries[0].text).toBe(entries[0].text);
});

it("rejects replaying the same operation ID on a different date", async () => {
  await writeGoalJournal(store, input);
  await expect(writeGoalJournal(store, { ...input, date: "2026-09-13" })).rejects.toThrow();
  expect(await store.readTextIfExists(dailyRel("2026-09-13"))).toBeNull();
});

it.each(["First\n\n    indented code", "First `open\nclose`", "First \\`open\nclose`"])("keeps a generated link visible through create, retry and edit: %s", async text => {
  const request = { ...input, text };
  await writeGoalJournal(store, request);
  const result = await readGoalJournal(store, goalRel);
  expect(result.entries).toHaveLength(1);
  const entry = result.entries[0];
  expect(entry.editable).toBe(true);
  expect(entry.measurements).toEqual(input.measurements);
  expect(entry.text).toContain(text);
  await writeGoalJournal(store, request);
  expect((await readGoalJournal(store, goalRel)).entries).toHaveLength(1);
  await writeGoalJournal(store, { ...request, action: "edit", blockId: entry.blockId, snapshot: entry.snapshot, text: entry.text });
  const edited = (await readGoalJournal(store, goalRel)).entries[0];
  expect(edited.editable).toBe(true);
  expect(edited.text).toBe(entry.text);
  expect(edited.measurements).toEqual(input.measurements);
});

it.each(["ratio:a", "ratio:", ":ratio", "ratio:a:"])("roundtrips single-colon measurement name %s through create, read and edit", async name => {
  const measurements = [{ name, value: 2, unit: "" }];
  await writeGoalJournal(store, { ...input, measurements });
  const entry = (await readGoalJournal(store, goalRel)).entries[0];
  expect(entry.editable).toBe(true);
  expect(entry.measurements).toEqual(measurements);
  expect(entry.text).not.toContain(`${name}::`);
  await writeGoalJournal(store, { ...input, action: "edit", blockId: entry.blockId, snapshot: entry.snapshot, text: entry.text, measurements: [{ ...measurements[0], value: 3 }] });
  const edited = (await readGoalJournal(store, goalRel)).entries[0];
  expect(edited.editable).toBe(true);
  expect(edited.measurements).toEqual([{ name, value: 3, unit: "" }]);
});

it.each(["- weight", "# score", "+ weight", "* weight", "1. weight", "> score"])("rejects structural measurement name %s before create or edit writes", async name => {
  const measurements = [{ name, value: 2, unit: "" }];
  await expect(writeGoalJournal(store, { ...input, measurements })).rejects.toThrow();
  expect(await store.readTextIfExists(dailyRel(date))).toBeNull();
  await writeGoalJournal(store, input);
  const before = await store.readFile(dailyRel(date));
  const entry = (await readGoalJournal(store, goalRel)).entries[0];
  await expect(writeGoalJournal(store, { ...input, action: "edit", blockId: entry.blockId, snapshot: entry.snapshot, measurements })).rejects.toThrow();
  expect(await store.readFile(dailyRel(date))).toBe(before);
});

it("edits in place with exact snapshots; unlinks only the current target and deletes the complete source", async () => {
  const other = "Personal/Goals/2026/other.md";
  await store.createIfMissing(other, "---\n---\n");
  await writeGoalJournal(store, { ...input, text: "Together [[Personal/Goals/2026/other]]" });
  let entry = (await readGoalJournal(store, goalRel)).entries[0];
  expect(entry.editable).toBe(true);
  await writeGoalJournal(store, { ...input, action: "edit", blockId: entry.blockId, snapshot: entry.snapshot, text: "Updated [[Personal/Goals/2026/other]]" });
  await expect(writeGoalJournal(store, { ...input, action: "delete", blockId: entry.blockId, snapshot: entry.snapshot })).rejects.toThrow(/修改|冲突/);
  entry = (await readGoalJournal(store, goalRel)).entries[0];
  await writeGoalJournal(store, { ...input, action: "unlink", blockId: entry.blockId, snapshot: entry.snapshot });
  expect((await readGoalJournal(store, goalRel)).entries).toEqual([]);
  const otherEntry = (await readGoalJournal(store, other)).entries[0];
  expect(otherEntry.measurements[0].value).toBe(68.2);
  await writeGoalJournal(store, { ...input, goalRel: other, action: "delete", blockId: otherEntry.blockId, snapshot: otherEntry.snapshot });
  expect((await readGoalJournal(store, other)).entries).toEqual([]);
});

it("refuses duplicated, lost or external app IDs and never offers edits for handwritten items", async () => {
  await writeGoalJournal(store, input);
  const entry = (await readGoalJournal(store, goalRel)).entries[0];
  await store.updateText(dailyRel(date), raw => raw + "\n^wa-note-one\n");
  expect((await readGoalJournal(store, goalRel)).entries[0].editable).toBe(false);
  await expect(writeGoalJournal(store, { ...input, action: "delete", blockId: entry.blockId, snapshot: entry.snapshot })).rejects.toThrow();
  await store.updateText(dailyRel(date), () => `Outside [[exercise]]\n\n${entry.snapshot}`);
  expect((await readGoalJournal(store, goalRel)).entries.every(e => !e.editable)).toBe(true);
  await expect(writeGoalJournal(store, { ...input, action: "delete", blockId: entry.blockId, snapshot: entry.snapshot })).rejects.toThrow();
});

it("rebuilds external changes/deletions and file ambiguities; series preserve same-day values and distinct units", async () => {
  await store.createIfMissing(dailyRel(date), "Outside [[exercise]]\nweight:: 70 kg\n\nAgain [[exercise]]\nweight:: 71 kg\n\nOther [[exercise]]\nweight:: 155 lb");
  const result = await readGoalJournal(store, goalRel);
  expect(result.entries).toHaveLength(3);
  expect(result.series.map(s => [s.unit, s.points.map(p => p.value)])).toEqual([["kg", [70, 71]], ["lb", [155]]]);
  await store.createIfMissing("Other/exercise.md", "other");
  expect((await readGoalJournal(store, goalRel)).entries).toEqual([]);
  await store.deleteFile("Other/exercise.md");
  await store.updateText(dailyRel(date), () => "Unlinked 70 kg");
  expect((await readGoalJournal(store, goalRel)).series).toEqual([]);
  await store.deleteFile(dailyRel(date));
  expect((await readGoalJournal(store, goalRel)).entries).toEqual([]);
});

it("supports measurement-only notes while leaving habit facts unchanged and respecting diary streak semantics", async () => {
  await writeGoalJournal(store, { ...input, text: "" });
  const raw = await store.readFile(dailyRel(date));
  expect(parseFrontmatter(raw).data).toEqual(parseFrontmatter(DAILY_SKELETON).data);
  const entry = (await readGoalJournal(store, goalRel)).entries[0];
  expect(entry.measurements).toEqual(input.measurements);
  expect(await recordStreak(store, date)).toBe(1);
  await writeGoalJournal(store, { ...input, action: "delete", blockId: entry.blockId, snapshot: entry.snapshot });
  expect(parseFrontmatter(await store.readFile(dailyRel(date))).data).toEqual(parseFrontmatter(DAILY_SKELETON).data);
  // 删掉条目后只剩空的自动记录节，日记模板要等用户手写时才由编辑器垫进来。
  const notes = (await new DailyNotes(store).readDay(date)).notes;
  expect(notes).toBe("### 自动记录");
  expect(notes).not.toContain("### 高光时刻");
  expect(await recordStreak(store, date)).toBe(1);
});

it("accepts Work-domain goal paths (work 模式按域复用同一随记管线)", async () => {
  const workRel = "Work/Goals/2026/韧性看网.md";
  await store.createIfMissing(workRel, "---\ntitle: 韧性看网\n---\n");
  await writeGoalJournal(store, { ...input, goalRel: workRel });
  const entries = (await readGoalJournal(store, workRel)).entries;
  expect(entries[0]?.text).toBe("Feeling good");
  expect(entries[0]?.targets).toEqual([workRel]);
  await writeGoalJournal(store, { ...input, goalRel: workRel, action: "edit", blockId: entries[0].blockId, snapshot: entries[0].snapshot, text: "Updated", measurements: [] });
  const edited = (await readGoalJournal(store, workRel)).entries[0];
  expect(edited.text).toBe("Updated");
  expect(edited.targets).toEqual([workRel]);
});

it("filters the global journal by domain without hiding unassociated notes from life", async () => {
  const workRel = "Work/Goals/2026/韧性看网.md";
  await store.createIfMissing(workRel, "---\ntitle: 韧性看网\n---\n");
  await writeGoalJournal(store, { ...input, goalRel: "", operationId: "free", text: "无关联" });
  await writeGoalJournal(store, { ...input, operationId: "life", text: "生活目标" });
  await writeGoalJournal(store, { ...input, goalRel: workRel, operationId: "work", text: "工作目标" });
  const life = (await readGoalJournal(store, "", {}, "life")).entries.map(e => e.text);
  expect(life).toContain("无关联");
  expect(life).toContain("生活目标");
  expect(life).not.toContain("工作目标");
  const work = (await readGoalJournal(store, "", {}, "work")).entries.map(e => e.text);
  expect(work).toEqual(["工作目标"]);
  expect((await readGoalJournal(store)).entries.map(e => e.text)).toEqual(life);
});

it("rejects goal paths outside the two domain roots", async () => {
  await expect(readGoalJournal(store, "Etc/Goals/2026/x.md")).rejects.toThrow("目标路径无效");
  await expect(readGoalJournal(store, "Work/Goals/x.md")).rejects.toThrow("目标路径无效");
});
