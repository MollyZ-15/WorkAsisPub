import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { expect, it } from "vitest";

function store(value: any) {
  const listeners = new Set<() => void>();
  return { getSnapshot: () => value, subscribe(fn: () => void) { listeners.add(fn); return () => listeners.delete(fn); },
    update(next: any) { value = { ...value, ...next }; listeners.forEach(fn => fn()); } };
}

function mount(root = "/current/data", phase = "ready", delay?: Promise<void>, opening?: Promise<void>) {
  const items = [{ workspaceId: "old", path: "/old", sessionIds: ["history"] }];
  const workspaces = store({ phase, items, archivedSessionIds: [] });
  const selection = (id: string) => ({ byId: { [id]: { id, retainedBy: { mainView: 1 } } } });
  const sessions = store({ phase, ids: ["history"], ...selection("history") });
  let created = 0;
  const disposers: Array<() => void> = [];
  const messages: unknown[] = [];
  let plugin: any;
  const packageUrl = new URL("../../server/dsh-plugin/package.json", import.meta.url);
  const manifest = JSON.parse(readFileSync(packageUrl, "utf8"));
  const filename = new URL(manifest.exports["./client"], packageUrl);
  runInNewContext(readFileSync(filename, "utf8"), {
    window: { parent: { postMessage(message: unknown) { messages.push(message); } }, location: { hash: root ? `#workasis-root=${encodeURIComponent(root)}` : "" },
      __ModuleLoader__: { load(entry: any) { expect(entry.id).toBe("@workasis/dsh-tools"); plugin = entry.factory(); } } },
    URLSearchParams, console, setTimeout, clearTimeout, AbortSignal,
  });
  plugin.apply({
    effect(fn: () => () => void) { disposers.push(fn()); },
    workspaces: { list: workspaces, async create({ path }: { path: string }) {
      await delay;
      const existing = items.find(w => w.path === path);
      if (existing) return existing;
      const workspace = { workspaceId: path, path, sessionIds: [] };
      items.push(workspace); workspaces.update({ items }); return workspace;
    } },
    sessions: { list: sessions,
      async using(id: string, _options: unknown, ready: () => void) {
        expect(id).toBe("history");
        await opening;
        ready();
      },
      async create({ workspaceId }: { workspaceId: string }) {
      const id = `new-${++created}`;
      items.find(w => w.workspaceId === workspaceId)!.sessionIds.push(id);
      sessions.update({ ids: [...sessions.getSnapshot().ids, id] }); return id;
    } },
    uiWorkspace: { openSession(id: string) { sessions.update(selection(id)); } },
  });
  return { items, workspaces, sessions, messages, select: (id: string) => sessions.update(selection(id)), dispose: () => disposers.forEach(fn => fn()), created: () => created };
}
const settle = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); };

it("overrides historical selection without altering old workspaces or sessions, once per mount", async () => {
  const app = mount(); await settle();
  expect(Object.keys(app.sessions.getSnapshot().byId)[0]).toBe("new-1");
  expect(app.items).toEqual([
    { workspaceId: "old", path: "/old", sessionIds: ["history"] },
    { workspaceId: "/current/data", path: "/current/data", sessionIds: ["new-1"] },
  ]);
  app.select("history"); await settle();
  expect(app.created()).toBe(1);
  expect(Object.keys(app.sessions.getSnapshot().byId)[0]).toBe("history");
});
it("reads the target independently for each iframe", async () => {
  const a = mount("/first"); const b = mount("/second # notes"); await settle();
  expect(a.items[1]?.path).toBe("/first"); expect(b.items[1]?.path).toBe("/second # notes");
});

it("reports this iframe's current session and stops reporting after disposal", async () => {
  const app = mount(); await settle();
  expect(app.messages.at(-1)).toEqual({ type: "workasis-session", sessionId: "new-1" });
  app.select("history");
  expect(app.messages.at(-1)).toEqual({ type: "workasis-session", sessionId: "history" });
  app.dispose();
  const count = app.messages.length;
  app.select("other");
  expect(app.messages).toHaveLength(count);
});
it("waits for both native stores", async () => {
  const app = mount("/current/data", "loading"); await settle();
  expect(app.created()).toBe(0);
  app.workspaces.update({ phase: "ready" }); await settle(); expect(app.created()).toBe(0);
  app.sessions.update({ phase: "ready" }); await settle(); expect(app.created()).toBe(1);
});
it("does nothing outside the embedded opening", async () => {
  const app = mount(""); await settle(); expect(app.created()).toBe(0);
  expect(Object.keys(app.sessions.getSnapshot().byId)[0]).toBe("history");
});
it("selects an existing target workspace without replacing it or reusing its historical session", async () => {
  const app = mount("/old"); await settle();
  expect(app.items).toEqual([{ workspaceId: "old", path: "/old", sessionIds: ["history", "new-1"] }]);
  expect(Object.keys(app.sessions.getSnapshot().byId)[0]).toBe("new-1");
});
it("unsubscribes when closed before readiness", async () => {
  const app = mount("/current/data", "loading"); app.dispose();
  app.workspaces.update({ phase: "ready" }); app.sessions.update({ phase: "ready" }); await settle();
  expect(app.created()).toBe(0); expect(app.items).toHaveLength(1);
});
it("does not select or create a session after disposal during workspace creation", async () => {
  let resolve!: () => void;
  const app = mount("/current/data", "ready", new Promise<void>(r => { resolve = r; }));
  app.dispose(); resolve(); await settle();
  expect(app.created()).toBe(0); expect(Object.keys(app.sessions.getSnapshot().byId)[0]).toBe("history");
});

it("lets native startup finish a fresh workspace blank without a second create", async () => {
  const app = mount("/old", "loading");
  app.sessions.update({ byId: {}, phase: "ready" });
  app.workspaces.update({ phase: "ready" });
  await settle();
  app.sessions.update({ ids: ["history", "native"], byId: {
    native: { id: "native", blank: true, cwd: "/old", retainedBy: { mainView: 1 } },
  } });
  await settle();
  expect(app.created()).toBe(0);
  expect(app.messages.at(-1)).toEqual({ type: "workasis-session", sessionId: "native" });
  app.dispose();
});

it("waits for the restored sidebar session before selecting a fresh blank", async () => {
  const opening = Promise.withResolvers<void>();
  const app = mount("/old", "ready", undefined, opening.promise);
  await settle();
  expect(app.created()).toBe(0);
  opening.resolve();
  await settle();
  expect(app.created()).toBe(1);
  expect(app.messages.at(-1)).toEqual({ type: "workasis-session", sessionId: "new-1" });
  app.dispose();
});

it("does not override navigation while the restored session opens", async () => {
  const opening = Promise.withResolvers<void>();
  const app = mount("/old", "ready", undefined, opening.promise);
  app.select("user-choice");
  opening.resolve();
  await settle();
  expect(app.created()).toBe(0);
  expect(app.messages.at(-1)).toEqual({ type: "workasis-session", sessionId: "user-choice" });
  app.dispose();
});
