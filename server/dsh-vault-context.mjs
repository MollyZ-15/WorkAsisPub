export { assembleVaultRules } from "./dsh-plugin/core.mjs";
import { mkdir } from "node:fs/promises";
import path from "node:path";

/**
 * `admit(method, body, domain)`：`domain` 是浏览器声明的归属，缺省表示没表态
 * （按 Life 落，见 lib/mode.ts 的缺省归属）。只在建会话时用得到。
 */
export function createVaultAdmission({ contextUrl, secret, rpcCall, workspace = "", localVaultWorkspace = false, fetchImpl = fetch, pollMs = 500, getInstance = () => undefined }) {
  async function operation(body) {
    const response = await fetchImpl(contextUrl, {
      method: "POST",
      headers: { "content-type": "application/json", "x-dsh-internal": secret },
      body: JSON.stringify(body), signal: AbortSignal.timeout(5000),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error ?? `Vault admission HTTP ${response.status}`);
    return result;
  }
  return {
    async admit(method, body, domain) {
      const request = body?.payload?.args?.request;
      if (!request || typeof request !== "object") throw new Error("Invalid native request");
      if (method === "session/create" && request.sessionId !== undefined) {
        // DSH names a reusable blank on workspace opens. Always ask the host
        // for a fresh ID so a previous vault or domain cannot be rebound.
        if (typeof request.workspaceId !== "string" || !request.workspaceId) {
          throw new Error("Cannot adopt an existing session; create a fresh conversation");
        }
        delete request.sessionId;
      }
      if (method !== "session/create" && typeof request.sessionId !== "string") throw new Error("sessionId required");
      const { lease, generation, root } = await operation({ action: "acquire", instance: getInstance(), ...(method === "session/create" ? {} : { sessionId: request.sessionId }) });
      if (method === "session/create" && (localVaultWorkspace || workspace)) {
        try {
          if (typeof generation !== "string" || !/^[a-zA-Z0-9-]+$/.test(generation)) throw new Error("Vault generation missing");
          if (localVaultWorkspace) {
            if (typeof root !== "string" || !path.isAbsolute(root)) throw new Error("Current vault root missing");
            // Resolve the leased root on every opening, not a startup path or client hint.
            const resolved = await rpcCall("workspace/create", { path: root });
            const id = resolved?.workspace?.workspaceId;
            if (typeof id !== "string" || !id) throw new Error("Native workspace identity missing");
            request.workspaceId = id;
            delete request.cwd;
          } else {
            const cwd = path.join(workspace, generation);
            await mkdir(cwd, { recursive: true });
            delete request.workspaceId;
            request.cwd = cwd;
          }
        } catch (error) {
          await operation({ action: "release", lease });
          throw error;
        }
      }
      // A fork keeps the source session's domain: branching a work conversation
      // stays work even if the browser happens to be in the other mode.
      const bindDomain = method === "session/fork" ? { inheritFrom: request.sessionId } : domain === undefined ? {} : { domain };
      return {
        async abortBeforeForward() {
          await operation({ action: "release", lease });
        },
        async complete(reply) {
          // A missing/transport-truncated reply has an unknown execution outcome.
          // Keep admission rather than permitting a potentially unsafe switch.
          if (!reply?.result) throw new Error("Native execution outcome unknown; admission retained");
          if (reply.result.ok && (method === "session/create" || method === "session/fork")) {
            const sessionId = reply.result.value?.sessionId;
            if (typeof sessionId !== "string") throw new Error("Native session identity missing");
            await operation({ action: "bind", lease, sessionId, ...bindDomain });
          }
          if (reply.result.ok && (method === "session/prompt" || method === "session/updateQueue")) {
            for (;;) {
              await new Promise((resolve) => setTimeout(resolve, pollMs));
              const list = await rpcCall("session/list", {});
              const session = list.items?.find((item) => item.sessionId === request.sessionId);
              if (session && session.running === false) break;
              if (!session) throw new Error("Native session state unknown; admission retained");
            }
          }
          await operation({ action: "release", lease });
        },
      };
    },
  };
}
