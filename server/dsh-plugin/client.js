// Native dsh browser module format; no host dependencies or credentials.
window.__ModuleLoader__.load({
  id: "@workasis/dsh-tools",
  factory: () => ({
    inject: ["workspaces", "sessions", "uiWorkspace"],
    apply(ctx) {
      const root = new URLSearchParams(window.location.hash.slice(1)).get("workasis-root");
      if (!root?.trim()) return;
      const mainSession = state => Object.values(state.byId).find(row => row.retainedBy?.mainView > 0);
      ctx.effect(() => {
        const notify = () => {
          const state = ctx.sessions.list.getSnapshot();
          if (state.phase !== "ready" || window.parent === window) return;
          const main = mainSession(state);
          window.parent.postMessage({ type: "workasis-session", sessionId: main?.id ?? null }, window.location.origin);
        };
        const stop = ctx.sessions.list.subscribe(notify);
        notify();
        return stop;
      });
      ctx.effect(() => {
        let disposed = false;
        let started = false;
        let initialIds;
        let fallback;
        const reconcile = (expired = false) => {
          if (disposed || started) return;
          const workspaces = ctx.workspaces.list.getSnapshot();
          const sessions = ctx.sessions.list.getSnapshot();
          if (workspaces.phase !== "ready" || sessions.phase !== "ready") return;
          const existing = workspaces.items.find(item => item.path === root);
          const main = mainSession(sessions);
          // Native restoration may already be creating a blank. Only accept a
          // new, selected blank in this vault, never an old session from disk.
          initialIds ??= new Set(sessions.ids);
          if (existing && !main && !expired) {
            fallback ??= setTimeout(() => reconcile(true), 10000);
            return;
          }
          clearTimeout(fallback);
          started = true;
          if (main?.blank && main.cwd === root && !initialIds.has(main.id)) return;
          const stillSelected = () => !disposed && mainSession(ctx.sessions.list.getSnapshot())?.id === main?.id;
          void (async () => {
            // The right sidebar shares the original session's open promise.
            // Let its reference settle before navigation retires that view.
            if (main) {
              try {
                await ctx.sessions.using(main.id, {
                  source: "workasisStartup", signal: AbortSignal.timeout(10000),
                }, () => {});
              } catch (error) {
                // An unavailable historical session must not block a fresh conversation.
                if (!disposed) console.warn("[workasis-tools] previous session unavailable", error);
              }
            }
            if (!stillSelected()) return;
            const workspace = existing ?? await ctx.workspaces.create({ path: root });
            if (!stillSelected()) return;
            // Always use a fresh session: old ones may belong to a previous vault generation.
            const id = await ctx.sessions.create({ workspaceId: workspace.workspaceId });
            if (stillSelected()) ctx.uiWorkspace.openSession(id);
          })().catch(error => console.warn("[workasis-tools] workspace selection failed", error));
        };
        const stopWorkspaces = ctx.workspaces.list.subscribe(reconcile);
        const stopSessions = ctx.sessions.list.subscribe(reconcile);
        reconcile();
        return () => { disposed = true; clearTimeout(fallback); stopWorkspaces(); stopSessions(); };
      });
    },
  }),
});
