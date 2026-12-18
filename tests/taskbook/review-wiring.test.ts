import { readFile } from "node:fs/promises";
import { expect, it } from "vitest";

it("retains acknowledged undo concurrency through retry", async () => {
  const source = await readFile("components/taskbook/TaskbookWorkspace.tsx", "utf8");
  expect(source).toContain("expectedEtag: snapshot.etag");
  expect(source).toContain("write(undo.command, undefined, undo.expectedEtag)");
  expect(source).toContain("write(retry.command, retry.inverse, retry.expectedEtag)");
});
it.each(["components/habits/HabitsWorkspace.tsx", "app/(main)/habits/[name]/page.tsx"])("refreshes shared fact consumers in %s", async file => {
  const source = await readFile(file, "utf8");
  expect(source).toContain("refreshTaskbook(mutate, () => router.refresh())");
  expect(source).not.toMatch(/await mutate\(`/);
});
