import type { AgentGateway } from "./gateway";
import type { StreamActivity, StreamEvent } from "./stream-events";
import type { Domain } from "@/lib/mode";

export type StructuredOptions = { signal?: AbortSignal; onProgress?: (p: StreamActivity) => void };
/** Collect internally; only consumers' validated output can leave the server. */
export async function collectStructured(gateway: AgentGateway, sessionId: string, prompt: string,
    domain?: Domain, options: StructuredOptions = {}, maxChars = 1_000_000): Promise<string> {
  options.signal?.throwIfAborted();
  let result = "";
  const progressOptions = { streamMode: "structured" as const, onProgress: options.onProgress, cancelOnAbort: !!options.signal };
  for await (const chunk of gateway.chat(sessionId, prompt, domain, options.signal, progressOptions)) {
    options.signal?.throwIfAborted();
    result += chunk;
    if (result.length > maxChars) throw new Error("AI 结果超出大小限制");
  }
  options.signal?.throwIfAborted();
  return result.trim();
}
export type StructuredEmitter<P> = (p: StreamEvent<never, P>) => void;
