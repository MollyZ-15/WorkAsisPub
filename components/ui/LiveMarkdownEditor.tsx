"use client";

import { createElement, useEffect, useImperativeHandle, useRef, type Ref } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Compartment, EditorState, StateEffect, StateField } from "@codemirror/state";
import { Decoration, EditorView, WidgetType, keymap, placeholder as placeholderExtension, type DecorationSet } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap, isolateHistory } from "@codemirror/commands";
import { markdown, markdownKeymap } from "@codemirror/lang-markdown";
import { parseKnowledgeMarkdown } from "@/lib/work/learning/markdown";
import ReviewMarkdown from "@/components/review/ReviewMarkdown";

export type LiveMarkdownEditorHandle = { selectionStart: number; focus: () => void };
export type LiveMarkdownEditorProps = {
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  "aria-label"?: string;
  id?: string;
  autoFocus?: boolean;
  rows?: number;
  placeholder?: string;
  className?: string;
  editorRef?: Ref<LiveMarkdownEditorHandle>;
  diaryDate?: string;
  reviewId?: string;
  preserveSoftBreaks?: boolean;
};

/** Full-document parsing preserves block boundaries and reference definitions. */
export function previewBlocks(state: EditorState, preserveSoftBreaks = false) {
  const source = state.doc.toString();
  const tree = parseKnowledgeMarkdown(source);
  const definitions = tree.children.filter((node) => node.type === "definition")
    .map((node) => source.slice(node.position!.start.offset!, node.position!.end.offset!)).join("\n\n");
  const blocks: { from: number; to: number; content: string }[] = [];
  for (const node of tree.children) {
    if (node.type === "definition" || !node.position) continue;
    const from = node.position.start.offset!;
    const to = node.position.end.offset!;
    let ranges = [{ from, to }];
    // Single-line list items are independent; nested/continued lists stay whole.
    if (!preserveSoftBreaks && node.type === "list" && node.children.every((item) => item.position?.start.line === item.position?.end.line)) {
      ranges = node.children.map((item) => ({ from: item.position!.start.offset!, to: item.position!.end.offset! }));
    }
    // Soft-wrapped paragraphs can preview previous lines, but never split an
    // inline construct spanning lines (links, emphasis, code, hard breaks).
    if (!preserveSoftBreaks && node.type === "paragraph" && node.children.every((child) =>
      child.type === "text" || (child.type !== "break" && child.position?.start.line === child.position?.end.line))) {
      const lines = [];
      for (let n = state.doc.lineAt(from).number; n <= state.doc.lineAt(to).number; n++) {
        const line = state.doc.line(n);
        const parsed = parseKnowledgeMarkdown(`${line.text}\n\n${definitions}`);
        if (parsed.children[0]?.type !== "paragraph") break;
        lines.push({ from: Math.max(from, line.from), to: Math.min(to, line.to) });
      }
      if (lines.length === state.doc.lineAt(to).number - state.doc.lineAt(from).number + 1) ranges = lines;
    }
    for (const range of ranges) {
      const active = state.selection.ranges.some((selection) => {
        const first = state.doc.lineAt(selection.from).from;
        const last = state.doc.lineAt(selection.to).to;
        return range.from <= last && range.to >= first;
      });
      if (!active && range.from < range.to) blocks.push({
        ...range, content: `${source.slice(range.from, range.to)}\n\n${definitions}`,
      });
    }
  }
  return blocks;
}

const widgetRoots = new WeakMap<HTMLElement, Root>();

class MarkdownWidget extends WidgetType {
  constructor(readonly content: string, readonly diaryDate?: string, readonly reviewId?: string, readonly preserveSoftBreaks = false) { super(); }
  eq(other: MarkdownWidget) {
    return this.content === other.content && this.diaryDate === other.diaryDate && this.reviewId === other.reviewId && this.preserveSoftBreaks === other.preserveSoftBreaks;
  }
  toDOM(view: EditorView) {
    const dom = document.createElement("div");
    dom.className = "py-1 cursor-text";
    const reveal = (event: Event) => {
      event.preventDefault();
      const pos = view.posAtDOM(dom);
      view.dispatch({ selection: { anchor: pos }, scrollIntoView: true });
      view.focus();
    };
    dom.addEventListener("mousedown", reveal);
    dom.addEventListener("click", reveal);
    const root = createRoot(dom);
    widgetRoots.set(dom, root);
    root.render(createElement(ReviewMarkdown, { content: this.content, diaryDate: this.diaryDate, reviewId: this.reviewId, preserveSoftBreaks: this.preserveSoftBreaks }));
    return dom;
  }
  ignoreEvent() { return true; }
  destroy(dom: HTMLElement) {
    const root = widgetRoots.get(dom);
    widgetRoots.delete(dom);
    // View destruction can run inside a React effect cleanup.
    queueMicrotask(() => root?.unmount());
  }
}

const refresh = StateEffect.define<null>();
const external = StateEffect.define<null>();

export function createPreviewField(context: () => { diaryDate?: string; reviewId?: string; preserveSoftBreaks?: boolean }) {
  const build = (state: EditorState) => Decoration.set(previewBlocks(state, context().preserveSoftBreaks).map((block) =>
    Decoration.replace({ block: true, widget: new MarkdownWidget(block.content, context().diaryDate, context().reviewId, context().preserveSoftBreaks) })
      .range(block.from, block.to)));
  return StateField.define<DecorationSet>({
    create: build,
    update(decorations, transaction) {
      // IME 组合期间只映射不重建:重建会替换输入法正在占用的 DOM,手机上组合会被
      // 瞬间打断(拼音字母直接落字)。刻意不监听 DOM composition 事件——在事件回调里
      // dispatch 本身就会让 iOS Safari 的组合失效,且 Android Chrome 的 EditContext
      // 模式根本不触发这些事件;CodeMirror 会把组合产生的事务统一标记为
      // input.type.compose,跨平台可靠。组合结束后的首个普通事务自然恢复重建。
      if (transaction.isUserEvent("input.type.compose")) return decorations.map(transaction.changes);
      return transaction.docChanged || transaction.selection || transaction.effects.some((e) => e.is(refresh))
        ? build(transaction.state) : decorations;
    },
    provide: (field) => EditorView.decorations.from(field),
  });
}

export default function LiveMarkdownEditor(props: LiveMarkdownEditorProps) {
  const host = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const latest = useRef(props);
  const compartments = useRef({ options: new Compartment() });
  useImperativeHandle(props.editorRef, () => ({
    get selectionStart() { return viewRef.current?.state.selection.main.from ?? 0; },
    focus() { viewRef.current?.focus(); },
  }), []);

  useEffect(() => { latest.current = props; });

  useEffect(() => {
    const previews = createPreviewField(() => ({ diaryDate: latest.current.diaryDate, reviewId: latest.current.reviewId, preserveSoftBreaks: latest.current.preserveSoftBreaks }));
    const view = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: latest.current.value,
        extensions: [
          history(), markdown(), keymap.of([...markdownKeymap, ...defaultKeymap, ...historyKeymap]),
          EditorView.lineWrapping, previews, compartments.current.options.of([]),
          EditorView.theme({
            "&": { fontSize: "13px", background: "var(--muted)", color: "var(--foreground)", borderRadius: "10px" },
            "&.cm-focused": { outline: "1px solid var(--primary)" },
            ".cm-content": { padding: "8px 12px", caretColor: "var(--foreground)" },
            ".cm-line": { padding: "0", fontFamily: "monospace", lineHeight: "1.625" },
            ".cm-scroller": { fontFamily: "inherit" },
            ".cm-placeholder": { color: "var(--muted-foreground)" },
          }),
          EditorView.updateListener.of((update) => {
            if (update.docChanged && !update.transactions.some((tr) => tr.effects.some((e) => e.is(external)))) {
              latest.current.onChange(update.state.doc.toString());
            }
          }),
        ],
      }),
    });
    viewRef.current = view;
    if (latest.current.autoFocus) view.focus();
    return () => { viewRef.current = null; view.destroy(); };
  }, []);

  useEffect(() => {
    const attributes: Record<string, string> = { "aria-label": props["aria-label"] ?? "Markdown", "aria-disabled": String(!!props.disabled) };
    if (props.id) attributes.id = props.id;
    viewRef.current?.dispatch({ effects: compartments.current.options.reconfigure([
      EditorView.editable.of(!props.disabled), EditorState.readOnly.of(!!props.disabled),
      EditorView.contentAttributes.of(attributes),
      placeholderExtension(props.placeholder ?? ""),
      EditorView.theme({ ".cm-content": { minHeight: `${Math.max(1, props.rows ?? 6) * 1.625 + 1}em` } }),
    ]) });
  }, [props.disabled, props.id, props["aria-label"], props.placeholder, props.rows]);

  useEffect(() => {
    viewRef.current?.dispatch({ effects: refresh.of(null) });
  }, [props.diaryDate, props.reviewId, props.preserveSoftBreaks]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const before = view.state.doc.toString();
    const after = props.value;
    if (before === after) return; // Controlled echoes must not reset selection or history.
    let from = 0;
    while (from < before.length && from < after.length && before[from] === after[from]) from++;
    let end = before.length;
    let nextEnd = after.length;
    while (end > from && nextEnd > from && before[end - 1] === after[nextEnd - 1]) { end--; nextEnd--; }
    view.dispatch({
      changes: { from, to: end, insert: after.slice(from, nextEnd) },
      effects: external.of(null), annotations: isolateHistory.of("full"),
    });
  }, [props.value]);

  return <div ref={host} className={`min-w-0 rounded-[10px] border border-[var(--border)] ${props.className ?? ""}`} />;
}
