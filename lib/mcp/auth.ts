import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type Database from "better-sqlite3";
import { openAppSettings } from "@/lib/settings/app-settings";
import type { Domain } from "@/lib/mode";

export const MCP_SCOPES = [
  "life:read",
  "life:write",
  "work:read",
  "work:write",
];
export const digest = (value: string) =>
  createHash("sha256").update(value).digest("hex");
const secret = () => randomBytes(32).toString("base64url");
const now = () => Math.floor(Date.now() / 1000);
export interface Grant {
  id: string;
  client: string;
  scopes: string[];
  expires: number;
  domainScopes: Partial<Record<Domain, string[]>>;
}
interface GrantRow {
  id: string;
  client: string;
  scopes: string;
  expires: number;
  revoked: number;
  resource: string;
}
interface Credential {
  hash: string;
  kind: string;
  grant_id: string;
  expires: number;
  used: number;
  redirect: string;
  challenge: string;
}
export interface Client {
  client_id: string;
  client_name: string;
  redirect_uris: string[];
  token_endpoint_auth_method: "none";
}
export class OAuthError extends Error {
  constructor(
    public code: string,
    public status = 400,
  ) {
    super(code);
  }
}
const invalid = () => new OAuthError("invalid_grant");
export function validScopes(scopes: string[]): boolean {
  return (
    scopes.length > 0 &&
    new Set(scopes).size === scopes.length &&
    scopes.every((s) => MCP_SCOPES.includes(s)) &&
    ["life", "work"].every(
      (d) => !scopes.includes(`${d}:write`) || scopes.includes(`${d}:read`),
    )
  );
}

export class McpAuth {
  readonly resource: string;
  constructor(
    readonly file: string,
    readonly origin: string,
  ) {
    if (new URL(origin).origin !== origin || !origin.startsWith("https://"))
      throw new Error("MCP requires a canonical HTTPS origin");
    this.resource = `${origin}/mcp`;
  }
  transaction<T>(run: (db: Database.Database) => T): T {
    const db = openAppSettings(this.file);
    try {
      db.pragma("busy_timeout = 5000");
      db.exec(`
        CREATE TABLE IF NOT EXISTS mcp_clients(id TEXT PRIMARY KEY, value TEXT NOT NULL, created INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS mcp_grants(id TEXT PRIMARY KEY, client TEXT NOT NULL, scopes TEXT NOT NULL, expires INTEGER NOT NULL, revoked INTEGER NOT NULL DEFAULT 0, resource TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS mcp_credentials(hash TEXT PRIMARY KEY, kind TEXT NOT NULL, grant_id TEXT NOT NULL, expires INTEGER NOT NULL, used INTEGER NOT NULL DEFAULT 0, redirect TEXT NOT NULL DEFAULT '', challenge TEXT NOT NULL DEFAULT '');
        CREATE TABLE IF NOT EXISTS mcp_pending(hash TEXT PRIMARY KEY, value TEXT NOT NULL, expires INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS mcp_limits(id TEXT PRIMARY KEY, window INTEGER NOT NULL, count INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS mcp_audit(id INTEGER PRIMARY KEY, at INTEGER NOT NULL, grant_id TEXT NOT NULL, operation TEXT NOT NULL, detail TEXT NOT NULL);
      `);
      const columns = db.prepare("PRAGMA table_info(mcp_grants)").all() as {
        name: string;
      }[];
      if (!columns.some((c) => c.name === "resource"))
        db.exec(
          "ALTER TABLE mcp_grants ADD COLUMN resource TEXT NOT NULL DEFAULT ''",
        );
      return db.transaction(() => run(db)).immediate();
    } finally {
      db.close();
    }
  }
  enabled(): boolean {
    return (
      this.transaction(
        (db) =>
          db
            .prepare("SELECT value FROM app_settings WHERE key='mcp.enabled'")
            .get() as { value: string } | undefined,
      )?.value === "1"
    );
  }
  private assertEnabled(db: Database.Database) {
    if (
      (
        db
          .prepare("SELECT value FROM app_settings WHERE key='mcp.enabled'")
          .get() as { value: string } | undefined
      )?.value !== "1"
    )
      throw new OAuthError("temporarily_unavailable", 503);
  }
  setEnabled(value: boolean): void {
    this.transaction((db) => {
      db.prepare(
        "INSERT OR REPLACE INTO app_settings VALUES ('mcp.enabled', ?)",
      ).run(value ? "1" : "0");
      if (!value) {
        db.prepare("UPDATE mcp_grants SET revoked=1").run();
        db.prepare("DELETE FROM mcp_pending").run();
      }
    });
  }
  limit(key: string, count: number, seconds = 60): void {
    const allowed = this.transaction((db) => {
      const window = Math.floor(now() / seconds);
      db.prepare("DELETE FROM mcp_limits WHERE window < ?").run(window - 2);
      db.prepare(
        "INSERT INTO mcp_limits VALUES (?, ?, 1) ON CONFLICT(id) DO UPDATE SET count=CASE WHEN window=excluded.window THEN count+1 ELSE 1 END, window=excluded.window",
      ).run(digest(key), window);
      return (
        (
          db
            .prepare("SELECT count FROM mcp_limits WHERE id=?")
            .get(digest(key)) as { count: number }
        ).count <= count
      );
    });
    if (!allowed) throw new OAuthError("rate_limit_exceeded", 429);
  }
  register(input: unknown): Client {
    const body = input as Record<string, unknown>;
    const redirects = body?.redirect_uris;
    if (
      !Array.isArray(redirects) ||
      redirects.length < 1 ||
      redirects.length > 5 ||
      redirects.some((value) => {
        try {
          const u = new URL(value);
          return (
            typeof value !== "string" ||
            value.length > 2048 ||
            u.hash ||
            u.username ||
            u.password ||
            !(
              u.protocol === "https:" ||
              (u.protocol === "http:" &&
                ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname))
            )
          );
        } catch {
          return true;
        }
      }) ||
      (body.token_endpoint_auth_method !== undefined &&
        body.token_endpoint_auth_method !== "none")
    )
      throw new OAuthError("invalid_client_metadata");
    const result: Client = {
      client_id: secret(),
      client_name:
        typeof body.client_name === "string"
          ? body.client_name.slice(0, 100)
          : "MCP client",
      redirect_uris: redirects,
      token_endpoint_auth_method: "none",
    };
    this.transaction((db) => {
      this.assertEnabled(db);
      db.prepare("DELETE FROM mcp_credentials WHERE expires<?").run(now());
      db.prepare("DELETE FROM mcp_audit WHERE at<?").run(now() - 90 * 86400);
      db.prepare(
        "DELETE FROM mcp_clients WHERE created < ? AND id NOT IN (SELECT client FROM mcp_grants)",
      ).run(now() - 86400);
      if (
        (
          db.prepare("SELECT count(*) AS n FROM mcp_clients").get() as {
            n: number;
          }
        ).n >= 1000
      )
        throw new OAuthError("registration_limit_exceeded", 429);
      db.prepare("INSERT INTO mcp_clients VALUES (?, ?, ?)").run(
        result.client_id,
        JSON.stringify(result),
        now(),
      );
    });
    return result;
  }
  client(id: string): Client {
    return this.transaction((db) => {
      const row = db
        .prepare("SELECT value FROM mcp_clients WHERE id=?")
        .get(id) as { value: string } | undefined;
      if (!row) throw new OAuthError("invalid_client");
      return JSON.parse(row.value);
    });
  }
  validateAuthorization(
    client: string,
    redirect: string,
    challenge: string,
    scopes: string[],
  ) {
    if (!this.client(client).redirect_uris.includes(redirect))
      throw new OAuthError("invalid_redirect_uri");
    if (!/^[A-Za-z0-9_-]{43}$/.test(challenge))
      throw new OAuthError("invalid_request");
    if (!validScopes(scopes)) throw new OAuthError("invalid_scope");
  }
  pending(value: unknown): string {
    const nonce = secret();
    this.transaction((db) => {
      db.prepare("DELETE FROM mcp_pending WHERE expires<?").run(now());
      db.prepare("INSERT INTO mcp_pending VALUES (?, ?, ?)").run(
        digest(nonce),
        JSON.stringify(value),
        now() + 600,
      );
    });
    return nonce;
  }
  consumePending<T>(nonce: string): T {
    return this.transaction((db) => {
      const row = db
        .prepare("SELECT value FROM mcp_pending WHERE hash=? AND expires>?")
        .get(digest(nonce), now()) as { value: string } | undefined;
      if (!row) throw new OAuthError("invalid_request");
      db.prepare("DELETE FROM mcp_pending WHERE hash=?").run(digest(nonce));
      return JSON.parse(row.value);
    });
  }
  authorize(
    client: string,
    redirect: string,
    challenge: string,
    scopes: string[],
  ): string {
    this.validateAuthorization(client, redirect, challenge, scopes);
    return this.transaction((db) => {
      this.assertEnabled(db);
      const grant = secret();
      const code = secret();
      db.prepare(
        "INSERT INTO mcp_grants(id,client,scopes,expires,revoked,resource) VALUES (?, ?, ?, ?, 0, ?)",
      ).run(
        grant,
        client,
        JSON.stringify(scopes),
        now() + 30 * 86400,
        this.resource,
      );
      db.prepare(
        "INSERT INTO mcp_credentials(hash,kind,grant_id,expires,redirect,challenge) VALUES (?, 'code', ?, ?, ?, ?)",
      ).run(digest(code), grant, now() + 120, redirect, challenge);
      this.auditIn(db, grant, "authorize", { scopes });
      return code;
    });
  }
  private grant(db: Database.Database, id: string): GrantRow {
    this.assertEnabled(db);
    const row = db
      .prepare(
        "SELECT * FROM mcp_grants WHERE id=? AND revoked=0 AND expires>? AND resource=?",
      )
      .get(id, now(), this.resource) as GrantRow | undefined;
    if (!row) throw invalid();
    return row;
  }
  private issue(db: Database.Database, grant: GrantRow) {
    const access = secret(),
      refresh = secret();
    db.prepare(
      "DELETE FROM mcp_credentials WHERE grant_id=? AND kind='access'",
    ).run(grant.id);
    const insert = db.prepare(
      "INSERT INTO mcp_credentials(hash,kind,grant_id,expires) VALUES (?, ?, ?, ?)",
    );
    insert.run(
      digest(access),
      "access",
      grant.id,
      Math.min(now() + 600, grant.expires),
    );
    insert.run(digest(refresh), "refresh", grant.id, grant.expires);
    return {
      access_token: access,
      refresh_token: refresh,
      token_type: "Bearer",
      expires_in: 600,
      scope: JSON.parse(grant.scopes).join(" "),
    };
  }
  exchange(
    code: string,
    client: string,
    redirect: string,
    verifier: string,
    resource: string,
  ) {
    return this.transaction((db) => {
      const row = db
        .prepare(
          "SELECT * FROM mcp_credentials WHERE hash=? AND kind='code' AND used=0 AND expires>?",
        )
        .get(digest(code), now()) as Credential | undefined;
      if (
        !row ||
        row.redirect !== redirect ||
        resource !== this.resource ||
        !/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)
      )
        throw invalid();
      const actual = createHash("sha256").update(verifier).digest("base64url");
      if (
        actual.length !== row.challenge.length ||
        !timingSafeEqual(Buffer.from(actual), Buffer.from(row.challenge))
      )
        throw invalid();
      const grant = this.grant(db, row.grant_id);
      if (grant.client !== client) throw invalid();
      db.prepare("UPDATE mcp_credentials SET used=1 WHERE hash=?").run(
        row.hash,
      );
      return this.issue(db, grant);
    });
  }
  refresh(token: string, client: string, resource: string) {
    const result = this.transaction((db) => {
      const row = db
        .prepare(
          "SELECT * FROM mcp_credentials WHERE hash=? AND kind='refresh' AND expires>?",
        )
        .get(digest(token), now()) as Credential | undefined;
      if (!row || resource !== this.resource) throw invalid();
      const grant = this.grant(db, row.grant_id);
      if (grant.client !== client) throw invalid();
      if (row.used) {
        db.prepare("UPDATE mcp_grants SET revoked=1 WHERE id=?").run(grant.id);
        return null;
      }
      db.prepare("UPDATE mcp_credentials SET used=1 WHERE hash=?").run(
        row.hash,
      );
      return this.issue(db, grant);
    });
    if (!result) throw invalid();
    return result;
  }
  verify(token: string): Grant {
    if (token.length > 256) throw invalid();
    return this.transaction((db) => {
      const row = db
        .prepare(
          "SELECT grant_id FROM mcp_credentials WHERE hash=? AND kind='access' AND expires>?",
        )
        .get(digest(token), now()) as { grant_id: string } | undefined;
      if (!row) throw invalid();
      const grant = this.grant(db, row.grant_id);
      const scopes: string[] = JSON.parse(grant.scopes);
      const domainScopes: Grant["domainScopes"] = {};
      for (const d of ["life", "work"] as const) {
        const permissions = ["read", "write"].filter((p) =>
          scopes.includes(`${d}:${p}`),
        );
        if (permissions.length) domainScopes[d] = permissions;
      }
      return {
        id: grant.id,
        client: grant.client,
        scopes,
        expires: grant.expires,
        domainScopes,
      };
    });
  }
  activeGrant(id: string): Grant {
    return this.transaction((db) => {
      const grant = this.grant(db, id);
      const scopes: string[] = JSON.parse(grant.scopes);
      const domainScopes: Grant["domainScopes"] = {};
      for (const d of ["life", "work"] as const) {
        const permissions = ["read", "write"].filter((p) =>
          scopes.includes(`${d}:${p}`),
        );
        if (permissions.length) domainScopes[d] = permissions;
      }
      return {
        id: grant.id,
        client: grant.client,
        scopes,
        expires: grant.expires,
        domainScopes,
      };
    });
  }
  revokeGrant(id: string): void {
    this.transaction((db) => {
      db.prepare("UPDATE mcp_grants SET revoked=1 WHERE id=?").run(id);
      this.auditIn(db, id, "revoke", {});
    });
  }
  revokeToken(token: string, client: string): void {
    this.transaction((db) => {
      const row = db
        .prepare(
          "SELECT grant_id FROM mcp_credentials JOIN mcp_grants ON grant_id=id WHERE hash=? AND client=?",
        )
        .get(digest(token), client) as { grant_id: string } | undefined;
      if (row)
        db.prepare("UPDATE mcp_grants SET revoked=1 WHERE id=?").run(
          row.grant_id,
        );
    });
  }
  grants() {
    return this.transaction(
      (db) =>
        db
          .prepare(
            "SELECT id, client, scopes, expires, revoked, resource FROM mcp_grants ORDER BY rowid DESC LIMIT 100",
          )
          .all() as GrantRow[],
    );
  }
  audit(id: string, operation: string, detail: unknown) {
    this.transaction((db) => this.auditIn(db, id, operation, detail));
  }
  private auditIn(
    db: Database.Database,
    id: string,
    operation: string,
    detail: unknown,
  ) {
    db.prepare(
      "INSERT INTO mcp_audit(at,grant_id,operation,detail) VALUES (?, ?, ?, ?)",
    ).run(now(), id, operation, JSON.stringify(detail));
  }
}
