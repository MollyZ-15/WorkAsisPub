import { EditorSelection, EditorState, Transaction } from "@codemirror/state";
import type { DecorationSet } from "@codemirror/view";
import { describe, expect, it } from "vitest";
import { createPreviewField, previewBlocks } from "@/components/ui/LiveMarkdownEditor";

function preview(doc: string, anchor: number, head = anchor) {
  return previewBlocks(EditorState.create({ doc, selection: { anchor, head } }));
}

describe("live Markdown block selection", () => {
  it("reveals the active line including its end, but previews after Enter", () => {
    expect(preview("# Heading\n", 9)).toHaveLength(0);
    expect(preview("# Heading\n", 10).map((b) => b.content.trim())).toEqual(["# Heading"]);
  });

  it("previews completed paragraph lines and simple list items", () => {
    expect(preview("first\nsecond", 12).map((b) => b.content.trim())).toEqual(["first"]);
    expect(preview("- first\n- second", 16).map((b) => b.content.trim())).toEqual(["- first"]);
    expect(preview("3. first\n4. second", 18)[0].content.trim()).toBe("3. first");
  });

  it("keeps multiline constructs whole", () => {
    for (const doc of ["*first\nsecond*", "`first\nsecond`", "[first\nsecond](https://example.com)", "first  \nsecond", "```js\nx\n```", "- first\n  continuation", "Heading\n===", "> first\n> second"]) {
      expect(preview(doc, doc.length), doc).toHaveLength(0);
    }
  });

  it("does not replace blank lines or definitions", () => {
    const doc = "# heading\n\n\n[ref]: /target\n";
    expect(preview(doc, doc.length).map((b) => doc.slice(b.from, b.to))).toEqual(["# heading"]);
  });

  it("preserves full document reference context in every preview", () => {
    const doc = "[ref]: /target\n\n[link][ref]\n\n![image][photo]\n\n[photo]: images/pic.png\n";
    const blocks = preview(doc, doc.length);
    expect(blocks).toHaveLength(2);
    for (const block of blocks) {
      expect(block.content).toContain("[ref]: /target");
      expect(block.content).toContain("[photo]: images/pic.png");
    }
  });

  it("excludes every intersected line for forward, backward and multiple selections", () => {
    const doc = "# one\n\n# two\n\n# three";
    expect(preview(doc, 2, 9).map((b) => b.content.trim())).toEqual(["# three"]);
    expect(preview(doc, 9, 2).map((b) => b.content.trim())).toEqual(["# three"]);
    const state = EditorState.create({
      doc, selection: EditorSelection.create([EditorSelection.cursor(2), EditorSelection.cursor(doc.length)]),
      extensions: EditorState.allowMultipleSelections.of(true),
    });
    expect(previewBlocks(state).map((b) => b.content.trim())).toEqual(["# two"]);
  });
});

function widgetsOf(decorations: DecorationSet) {
  const widgets: unknown[] = [];
  decorations.between(0, Number.MAX_SAFE_INTEGER, (_from, _to, decoration) => {
    widgets.push(decoration.spec.widget);
  });
  return widgets;
}

describe("preview decorations during IME composition", () => {
  // Android Chrome 的 EditContext 模式不触发 DOM composition 事件,
  // 组合输入只能从事务的 userEvent 识别;期间必须只映射不重建,
  // 否则替换块重建 DOM 会把输入法组合中断,拼音被直接提交为字母。
  it("maps widgets instead of rebuilding them for compose transactions", () => {
    const field = createPreviewField(() => ({}));
    const doc = "# 标题\n\n正文";
    let state = EditorState.create({ doc, selection: { anchor: doc.length }, extensions: [field] });
    const before = widgetsOf(state.field(field));
    expect(before).toHaveLength(1);

    state = state.update({
      changes: { from: doc.length, insert: "n" },
      selection: { anchor: doc.length + 1 },
      annotations: Transaction.userEvent.of("input.type.compose"),
    }).state;
    const during = widgetsOf(state.field(field));
    expect(during).toHaveLength(1);
    expect(during[0]).toBe(before[0]);
  });

  it("rebuilds widgets again once a normal (non-compose) edit lands", () => {
    const field = createPreviewField(() => ({}));
    const doc = "# 标题\n\n正文";
    let state = EditorState.create({ doc, selection: { anchor: doc.length }, extensions: [field] });
    const before = widgetsOf(state.field(field));

    state = state.update({
      changes: { from: doc.length, insert: "n" },
      selection: { anchor: doc.length + 1 },
      annotations: Transaction.userEvent.of("input.type.compose"),
    }).state;
    state = state.update({
      changes: { from: doc.length + 1, insert: "i" },
      selection: { anchor: doc.length + 2 },
    }).state;
    const after = widgetsOf(state.field(field));
    expect(after).toHaveLength(1);
    expect(after[0]).not.toBe(before[0]);
  });
});

it("writing archive preview keeps authored paragraphs and numbered lists as full structural blocks", () => {
  const doc="第一行\n第二行\n\n3. First\n4. Second\n\n末尾";
  const state=EditorState.create({doc,selection:{anchor:doc.length}});
  expect(previewBlocks(state,true).map(b=>doc.slice(b.from,b.to))).toEqual(["第一行\n第二行","3. First\n4. Second"]);
  expect(previewBlocks(state).map(b=>doc.slice(b.from,b.to))).toEqual(["第一行","第二行","3. First","4. Second"]);
});
