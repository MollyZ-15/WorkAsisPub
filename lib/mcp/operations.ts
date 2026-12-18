import { digest, McpAuth, OAuthError } from "./auth";
export interface Operation {
  grant_id: string;
  id: string;
  hash: string;
  generation: string;
  domain: string;
  name: string;
  input: string;
  before_text: string;
  status: "pending" | "approved" | "running" | "done";
  result: string | null;
  expires: number;
}
function initialize(service: McpAuth) {
  service.transaction((db) =>
    db.exec(
      `CREATE TABLE IF NOT EXISTS mcp_operations(grant_id TEXT NOT NULL,id TEXT NOT NULL,hash TEXT NOT NULL,generation TEXT NOT NULL,domain TEXT NOT NULL,name TEXT NOT NULL,input TEXT NOT NULL,before_text TEXT NOT NULL,status TEXT NOT NULL,result TEXT,expires INTEGER NOT NULL,PRIMARY KEY(grant_id,id))`,
    ),
  );
}
export function operation(
  service: McpAuth,
  grant: string,
  id: string,
  name: string,
  domain: string,
  generation: string,
  input: unknown,
  before: unknown,
  approval: boolean,
): Operation {
  initialize(service);
  return service.transaction((db) => {
    const hash = digest(JSON.stringify({ name, domain, generation, input }));
    const row = db
      .prepare("SELECT * FROM mcp_operations WHERE grant_id=? AND id=?")
      .get(grant, id) as Operation | undefined;
    if (row) {
      if (row.hash !== hash || row.generation !== generation)
        throw new Error(
          "Operation ID reused with different input or data location",
        );
      if (row.status !== "done" && row.expires < Date.now())
        throw new Error("Operation approval expired; use a new operation ID");
      return row;
    }
    db.prepare(
      "INSERT INTO mcp_operations VALUES(?,?,?,?,?,?,?,?,?,NULL,?)",
    ).run(
      grant,
      id,
      hash,
      generation,
      domain,
      name,
      JSON.stringify(input),
      JSON.stringify(before),
      approval ? "pending" : "running",
      Date.now() + 600000,
    );
    return db
      .prepare("SELECT * FROM mcp_operations WHERE grant_id=? AND id=?")
      .get(grant, id) as Operation;
  });
}
export function completeOperation(
  service: McpAuth,
  grant: string,
  id: string,
  result: unknown,
) {
  service.transaction((db) =>
    db
      .prepare(
        "UPDATE mcp_operations SET status='done',result=? WHERE grant_id=? AND id=?",
      )
      .run(JSON.stringify(result), grant, id),
  );
}
export function pendingOperations(service: McpAuth): Operation[] {
  initialize(service);
  return service.transaction(
    (db) =>
      db
        .prepare(
          "SELECT * FROM mcp_operations WHERE status='pending' AND expires>? AND grant_id IN (SELECT id FROM mcp_grants WHERE revoked=0 AND expires>?) ORDER BY rowid DESC LIMIT 30",
        )
        .all(Date.now(), Math.floor(Date.now() / 1000)) as Operation[],
  );
}
export function approveOperation(service: McpAuth, grant: string, id: string) {
  initialize(service);
  const ok = service.transaction(
    (db) =>
      db
        .prepare(
          "UPDATE mcp_operations SET status='approved' WHERE grant_id=? AND id=? AND status='pending' AND expires>? AND grant_id IN(SELECT id FROM mcp_grants WHERE revoked=0 AND expires>?)",
        )
        .run(grant, id, Date.now(), Math.floor(Date.now() / 1000)).changes,
  );
  if (!ok) throw new OAuthError("Operation expired or revoked", 409);
  service.audit(grant, "approve", { operationId: id });
}
const queues = new Map<string, Promise<unknown>>();
export async function serializeOperation<T>(
  key: string,
  run: () => Promise<T>,
): Promise<T> {
  const next = (queues.get(key) ?? Promise.resolve()).catch(() => {}).then(run);
  queues.set(key, next);
  try {
    return await next;
  } finally {
    if (queues.get(key) === next) queues.delete(key);
  }
}
