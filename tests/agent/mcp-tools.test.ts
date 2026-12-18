import { approveOperation } from "../../lib/mcp/operations";
import { afterEach, expect, it, vi } from "vitest";
import { mkdtemp, rm, readdir } from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import { createHash } from "node:crypto";
import { McpAuth } from "../../lib/mcp/auth";
import {
  beginVaultSwitch,
  finishVaultSwitch,
  activeAiExecutions,
} from "../../lib/agent/vault-context";
import { runMcpTool } from "../../lib/mcp/tools";
const dirs: string[] = [];
afterEach(async () => {
  vi.unstubAllEnvs();
  for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true });
});
async function setup(scopes = ["work:read", "work:write"]) {
  const root = await mkdtemp(path.join(tmpdir(), "mcp-tools-"));
  dirs.push(root);
  const file = path.join(root, "app.db");
  vi.stubEnv("APP_DB_PATH", file);
  vi.stubEnv("DATABASE_PATH", path.join(root, "index.db"));
  vi.stubEnv("VAULT_PATH", path.join(root, "vault"));
  const switchId = beginVaultSwitch(file);
  finishVaultSwitch(
    file,
    path.join(root, "vault"),
    { ready: true, error: null },
    switchId,
  );
  const service = new McpAuth(file, "https://work.example");
  service.setEnabled(true);
  const client = service.register({
    redirect_uris: ["https://client.example/cb"],
  });
  const verifier = "v".repeat(48),
    challenge = createHash("sha256").update(verifier).digest("base64url");
  const tokens = service.exchange(
    service.authorize(
      client.client_id,
      client.redirect_uris[0],
      challenge,
      scopes,
    ),
    client.client_id,
    client.redirect_uris[0],
    verifier,
    service.resource,
  );
  return { service, grant: service.verify(tokens.access_token), file };
}
it("rejects missing domains, cross-domain reads and writes under readonly grants", async () => {
  const { service, grant } = await setup(["work:read"]);
  await expect(
    runMcpTool(service, grant, "read_taskbook", {}),
  ).rejects.toThrow();
  await expect(
    runMcpTool(service, grant, "read_taskbook", { domain: "life" }),
  ).rejects.toThrow();
  await expect(
    runMcpTool(service, grant, "write_taskbook", {
      domain: "work",
      operationId: "new-task-1",
      expectedEtag: "x",
      command: { kind: "state", id: "a", state: "done" },
    }),
  ).rejects.toThrow();
  expect(
    await runMcpTool(service, grant, "read_taskbook", { domain: "work" }),
  ).toMatchObject({ plans: [] });
});
it("writes real tasks once, rejects stale edits and requires owner approval for deletion", async () => {
  const { service, grant, file } = await setup();
  const snapshot = await runMcpTool(service, grant, "read_taskbook", {
    domain: "work",
  });
  const input = {
    domain: "work",
    operationId: "create-task-001",
    expectedEtag: snapshot.etag,
    command: {
      kind: "create",
      plan: {
        id: "mcp-task-1",
        goal: null,
        parentId: null,
        title: "Prepare report",
        notes: "",
        schedule: { precision: "day", start: "2026-10-18", end: "2026-10-18" },
        state: "todo",
        origin: "ai",
      },
    },
  };
  const first = await runMcpTool(service, grant, "write_taskbook", input);
  expect(await runMcpTool(service, grant, "write_taskbook", input)).toEqual(
    first,
  );
  const current = await runMcpTool(service, grant, "read_taskbook", {
    domain: "work",
  });
  expect(current.plans).toHaveLength(1);
  await expect(
    runMcpTool(service, grant, "write_taskbook", {
      ...input,
      operationId: "stale-edit-001",
      command: { kind: "state", id: "mcp-task-1", state: "done" },
    }),
  ).rejects.toThrow();
  const deletion = {
    domain: "work",
    operationId: "delete-task-001",
    expectedEtag: current.etag,
    command: { kind: "remove", id: "mcp-task-1" },
  };
  expect(
    await runMcpTool(service, grant, "write_taskbook", deletion),
  ).toMatchObject({ status: "approval_required" });
  expect(
    (await runMcpTool(service, grant, "read_taskbook", { domain: "work" }))
      .plans,
  ).toHaveLength(1);
  approveOperation(service, grant.id, "delete-task-001");
  await runMcpTool(service, grant, "write_taskbook", deletion);
  expect(
    (await runMcpTool(service, grant, "read_taskbook", { domain: "work" }))
      .plans,
  ).toHaveLength(0);
  expect(
    await readdir(path.join(path.dirname(file), "vault/.workasis-backups")),
  ).not.toHaveLength(0);
  expect(activeAiExecutions(file)).toBe(0);
  service.revokeGrant(grant.id);
  await expect(
    runMcpTool(service, grant, "read_taskbook", { domain: "work" }),
  ).rejects.toThrow();
});

it("requires approval for note replacement and persists recoverable original bytes", async () => {
  const { service, grant, file } = await setup(["life:read", "life:write"]);
  const original = await runMcpTool(service, grant, "read_day", {
    domain: "life",
    date: "2026-10-18",
  });
  const first = {
    domain: "life",
    date: "2026-10-18",
    notes: "First note",
    expectedEtag: original.etag,
    operationId: "note-create-001",
  };
  const saved = await runMcpTool(service, grant, "write_day_notes", first);
  expect(await runMcpTool(service, grant, "write_day_notes", first)).toEqual(
    saved,
  );
  const next = {
    ...first,
    notes: "Revised note",
    expectedEtag: saved.etag,
    operationId: "note-replace-001",
  };
  expect(
    await runMcpTool(service, grant, "write_day_notes", next),
  ).toMatchObject({ status: "approval_required" });
  expect(
    (
      await runMcpTool(service, grant, "read_day", {
        domain: "life",
        date: "2026-10-18",
      })
    ).notes,
  ).toBe("First note");
  approveOperation(service, grant.id, next.operationId);
  await runMcpTool(service, grant, "write_day_notes", next);
  expect(
    (
      await runMcpTool(service, grant, "read_day", {
        domain: "life",
        date: "2026-10-18",
      })
    ).notes,
  ).toBe("Revised note");
  expect(
    await readdir(path.join(path.dirname(file), "vault/.workasis-backups")),
  ).not.toHaveLength(0);
});

it("saves analysis through the normal review writer and blocks writes while switching vaults", async () => {
  const { service, grant, file } = await setup();
  const review = await runMcpTool(service, grant, "read_review", {
    domain: "work",
    id: "2026-10-W3",
  });
  const input = {
    domain: "work",
    id: "2026-10-W3",
    content: "# Work review\n\nUseful analysis",
    expectedEtag: review.etag,
    operationId: "review-save-001",
  };
  expect(await runMcpTool(service, grant, "save_review", input)).toMatchObject({
    ok: true,
  });
  expect(
    (
      await runMcpTool(service, grant, "read_review", {
        domain: "work",
        id: "2026-10-W3",
      })
    ).content,
  ).toContain("Useful analysis");
  const token = beginVaultSwitch(file);
  await expect(
    runMcpTool(service, grant, "read_taskbook", { domain: "work" }),
  ).rejects.toThrow();
  finishVaultSwitch(
    file,
    path.join(path.dirname(file), "vault"),
    { ready: true, error: null },
    token,
  );
  expect(activeAiExecutions(file)).toBe(0);
});
