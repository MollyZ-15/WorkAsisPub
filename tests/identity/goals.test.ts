import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, expect, it } from "vitest";
import { VaultStore } from "@/lib/vault/store";
import { createGoal, readGoal, renameGoal, updateGoalStatus, updateGoalCategory, deleteGoal } from "@/lib/goals/goals";
import { parseMetricSource } from "@/lib/goals/metric-source";
const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true }))); });
it("issues a goal ID and renames its title without moving or cascading", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "identity-")); roots.push(root);
  const store = new VaultStore(root);
  const rel = await createGoal(store, { year: 2026, title: "Read", status: "active" });
  const before = (await readGoal(store, rel))!;
  expect(before.taskbookGoalId).toMatch(/^g_[A-Za-z0-9_-]{8}$/);
  const library = `---\ngoal: ${before.taskbookGoalId}\n---\n[[Read]]\n`;
  await store.updateText("Personal/Library/book.md", () => library);
  await renameGoal(store, 2026, "Read", "Read books");
  expect(await readGoal(store, rel)).toMatchObject({ title: "Read books", taskbookGoalId: before.taskbookGoalId });
  expect(await store.readFile("Personal/Library/book.md")).toBe(library);
  expect(await store.readTextIfExists("Personal/Goals/2026/Read books.md")).toBeNull();
  expect(await updateGoalStatus(store, 2026, "Read books", "archived")).toBe(true);
  expect(await updateGoalCategory(store, 2026, "Read books", "Learning")).toBe(true);
  expect(await readGoal(store, rel)).toMatchObject({ status: "archived", category: "Learning" });
  expect(await deleteGoal(store, 2026, "Read books")).toBe(true);
  expect(await readGoal(store, rel)).toBeNull();
});

it("accepts only typed habit and quantity IDs in metric sources", () => {
  expect(parseMetricSource("habit:h_read0001").kind).toBe("habit");
  expect(parseMetricSource("quantity:q_words001").kind).toBe("quantity");
  expect(parseMetricSource("habit:Read").kind).toBe("unknown");
  expect(parseMetricSource("habit:q_words001").kind).toBe("unknown");
  expect(parseMetricSource("event:travel").kind).toBe("event");
});
