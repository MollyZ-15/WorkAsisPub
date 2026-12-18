import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, expect, it, vi } from "vitest";
const runtime = vi.hoisted(() => ({ ready: true, events: [] as string[] }));
vi.mock("@/lib/agent/ai-runtime", () => ({ ensureAIRuntime: async () => { runtime.events.push("ready-check"); return { status: runtime.ready ? "ready" : "failed" }; } }));
vi.mock("@/lib/agent/gateway", () => ({ getGateway: () => ({ async *chat() { runtime.events.push("chat"); yield "# 巡检报告\n一切正常。[[wiki/主题/测试]]"; } }) }));
import { VaultStore } from "@/lib/vault/store";
import { ensureWorkScaffold } from "@/lib/work/scaffold";
import { lintWiki } from "@/lib/work/learning/wiki";
const roots: string[] = [];
afterEach(async () => { vi.unstubAllEnvs(); runtime.events = []; runtime.ready = true; for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }); });
async function store() { const root = await mkdtemp(path.join(os.tmpdir(), "wiki-runtime-")); roots.push(root); await ensureWorkScaffold(root); const s = new VaultStore(root); await s.createIfMissing("Work/wiki/主题/测试.md", "# 测试\n测试依据"); vi.stubEnv("AGENT_BACKEND", "dsh"); return s; }
it("waits for runtime readiness before submitting model requests", async () => { await lintWiki(await store()); expect(runtime.events).toEqual(["ready-check", "chat"]); });
it("does not submit to an unavailable runtime", async () => { const s = await store(); runtime.ready = false; await expect(lintWiki(s)).rejects.toThrow("尚未就绪"); expect(runtime.events).toEqual(["ready-check"]); });
