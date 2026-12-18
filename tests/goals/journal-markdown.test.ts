import { expect, it } from "vitest";
import { parseJournal, validateMeasurements } from "@/lib/goals/journal-markdown";

const goal = "Personal/Goals/2026/exercise.md";
const files = [goal, "Other/sleep.md"];

it("resolves actual file identities, fragments and aliases, not display names or ambiguous stems", () => {
  const raw = `[[${goal}#section|运动]] [[exercise#^block]] [[missing]]\n\n[[exercise]]`;
  expect(parseJournal(raw, files).map(b => b.targets)).toEqual([[goal], [goal]]);
  expect(parseJournal("[[exercise]]", [...files, "Other/exercise.md"])).toEqual([]);
  expect(parseJournal("[[../exercise]] [[/exercise]] [[运动]]", files)).toEqual([]);
});

it("ignores frontmatter, headings, code, comments, escaped links, embeds and tables", () => {
  const raw = `---\nlink: '[[exercise]]'\n---\n# [[exercise]]\n\n\`[[exercise]]\` ![[exercise]] \\[[exercise]]\n\n<!-- [[exercise]] -->\n\n\`\`\`md\n[[exercise]]\n\`\`\`\n\n    [[exercise]]\n\n| link |\n| --- |\n| [[exercise]] |\n\nvisible [[exercise]]`;
  const blocks = parseJournal(raw, files);
  expect(blocks).toHaveLength(1);
  expect(blocks[0].snapshot).toBe("visible [[exercise]]");
});

it("owns links at the innermost list item without duplicating children; retains multiline fields", () => {
  const raw = "- parent [[exercise]]\n  feeling good\n  weight:: 68.2 kg\n  ^wa-note-one\n  - child [[sleep]]\n    score:: 2\n\nplain [[exercise]]\nweight:: 69 kg";
  const blocks = parseJournal(raw, [...files]);
  expect(blocks.map(b => b.targets)).toEqual([[goal], ["Other/sleep.md"], [goal]]);
  expect(blocks[0].excerpt).not.toContain("child");
  expect(blocks[0].blockId).toBe("wa-note-one");
  expect(blocks[0].measurements).toEqual([{ name: "weight", value: 68.2, unit: "kg" }]);
  expect(blocks[1].measurements).toEqual([{ name: "score", value: 2, unit: "" }]);
});

it("never infers numbers from prose, code or malformed fields", () => {
  const raw = "[[exercise]]\nI want 60 kg\nbad:: Infinity kg\nexp:: 1e3 kg\nword:: 2kg\n`code:: 3 kg`\nempty:: -0.5\nweight:: 70 kg\nweight:: 71 kg";
  expect(parseJournal(raw, files)[0].measurements).toEqual([{ name: "empty", value: -0.5, unit: "" }]);
  expect(() => validateMeasurements([{ name: "w", value: Infinity, unit: "kg" }])).toThrow();
  expect(() => validateMeasurements([{ name: "a::b", value: 1, unit: "" }])).toThrow();
  expect(() => validateMeasurements([{ name: "w", value: 1, unit: "" }, { name: "w", value: 2, unit: "" }])).toThrow();
  expect(validateMeasurements([{ name: "w", value: 0, unit: "" }])).toEqual([{ name: "w", value: 0, unit: "" }]);
});

it("does not turn partially hidden fields or nested blockquotes into measurements", () => {
  expect(parseJournal("[[exercise]]\nweight:: 70 `kg`\nscore:: 2 <!-- example -->", files)[0].measurements).toEqual([]);
});
