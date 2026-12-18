/** Ignis supports vault-relative ?file= navigation; use one named tab in the UI. */
export function editorUrl(base: string, rel?: string) {
  const url = new URL(base);
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) throw new Error("编辑器地址无效");
  if (!url.searchParams.has("vault")) url.searchParams.set("vault", "workasis");
  if (rel) url.searchParams.set("file", rel);
  else url.searchParams.delete("file");
  return url.href;
}

type EditorClick = Pick<import("react").MouseEvent<HTMLAnchorElement>,
  "currentTarget" | "button" | "defaultPrevented" | "metaKey" | "ctrlKey" | "shiftKey" | "altKey" | "preventDefault">;

let editorWindow: Window | null = null;
let cancelPending: (() => void) | undefined;

/** Keep ordinary links and modifier clicks usable even without the Ignis bridge. */
export function openIgnis(event: EditorClick) {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  const url = new URL(event.currentTarget.href);
  if (!["https:", "http:"].includes(url.protocol)) return;
  const vault = url.searchParams.get("vault");
  if (!vault || typeof MessageChannel === "undefined") return;
  const tab = editorWindow && !editorWindow.closed ? editorWindow : window.open("", "workasis-obsidian");
  if (!tab) return;
  event.preventDefault();
  cancelPending?.();
  editorWindow = tab;
  tab.focus();
  const navigate = () => { if (!tab.closed) tab.location.href = url.href; };
  // A fresh about:blank inherits our origin. A running cross-origin editor
  // can only be contacted by message, never by reading its document.
  let fresh = false;
  try { fresh = tab.location.href === "about:blank"; } catch { /* cross-origin */ }
  if (fresh) return navigate();

  const channel = new MessageChannel();
  const timeout = window.setTimeout(() => { cancel(); navigate(); }, 2500);
  const cancel = () => {
    window.clearTimeout(timeout);
    channel.port1.close();
    cancelPending = undefined;
  };
  cancelPending = cancel;
  channel.port1.onmessage = ({ data }) => {
    cancel();
    if (data !== "accepted") navigate();
  };
  tab.postMessage({ type: "workasis:open", vault, file: url.searchParams.get("file") }, url.origin, [channel.port2]);
}
