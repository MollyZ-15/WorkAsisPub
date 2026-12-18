import path from "node:path";
import { vaultPath } from "@/lib/env";
import { VaultStore, BlockMissingError, VaultConflictError } from "@/lib/vault/store";
import { NotesConflictError } from "@/lib/vault/daily";
import { readGoalJournal, writeGoalJournal } from "@/lib/goals/journal";

function failure(error: unknown) {
  const message = error instanceof Error ? error.message : "随记操作失败";
  const status = error instanceof NotesConflictError || error instanceof VaultConflictError || error instanceof BlockMissingError
    ? 409 : message.includes("目标不存在") ? 404 : 400;
  return Response.json({ error: message }, { status });
}

export async function GET(request: Request) {
  try {
    const query = new URL(request.url).searchParams;
    const goalRel = query.get("goal") ?? "";
    const domain = query.get("domain") ?? "life";
    if (domain !== "life" && domain !== "work") throw new Error("域参数无效");
    const limit = Number(query.get("limit") ?? 20), offset = Number(query.get("offset") ?? 0);
    if (!Number.isInteger(limit) || limit < 1 || limit > 200 || !Number.isInteger(offset) || offset < 0) throw new Error("分页参数无效");
    const root = vaultPath();
    const data = await readGoalJournal(new VaultStore(root), goalRel, { from: query.get("from") ?? undefined, to: query.get("to") ?? undefined }, domain);
    return Response.json({
      entries: data.entries.slice(offset, offset + limit).map(entry => ({ ...entry,
        sourceHref: entry.automatic?.href ?? `obsidian://open?vault=${encodeURIComponent(path.basename(root))}&file=${encodeURIComponent(entry.source + (entry.blockId ? `#^${entry.blockId}` : ""))}`,
      })),
      series: data.series,
      sourceRecords: data.sourceRecords,
      nextOffset: offset + limit < data.entries.length ? offset + limit : null,
    });
  } catch (error) { return failure(error); }
}

export async function POST(request: Request) {
  try {
    // Edit date identifies the source file; targetDate/targetGoalRel correct
    // the record in-place without changing its stable source/block identity.
    const input: unknown = await request.json();
    await writeGoalJournal(new VaultStore(vaultPath()), input);
    // Saving and refreshing are separate requests: a failed projection cannot undo a saved source.
    return Response.json({ saved: true });
  } catch (error) { return failure(error); }
}
