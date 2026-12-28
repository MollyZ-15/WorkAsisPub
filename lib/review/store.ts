import { createHash } from "node:crypto";
import { vaultContext } from "@/lib/agent/vault-context";
import { mkdirSync } from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import type { ReviewKind } from "./template";

/**
 * 复盘初稿存储(应用数据,落 app.db 与对话记录同库):
 * 初稿未确认前只是草稿,不进 vault;确认后才落独立复盘文件。
 */

export interface ReviewDraft {
  id: string;
  kind: ReviewKind;
  content: string;
  status: "draft" | "confirmed";
  /** 确认时 AI 顺带的成就卡/下周计划建议 */
  suggestion: string | null;
  updatedAt: string;
}

// Historical unscoped drafts are retained but not exposed to another desktop vault.
function storageId(dbPath:string,id:string):string {
  if(process.env.AGENT_BACKEND!=="desktop-sdk") return id;
  const current=vaultContext(dbPath);
  if(!current.root||current.switching) throw new Error("复盘数据目录暂不可用");
  const canonical=path.resolve(current.root);
  const root=process.platform==="win32"?canonical.toLowerCase():canonical;
  return `desktop:${createHash("sha256").update(root).digest("hex")}:${id}`;
}
function openReviewDb(dbPath: string): Database.Database {
  if (dbPath !== ":memory:") {
    mkdirSync(path.dirname(path.resolve(dbPath)), { recursive: true });
  }
  const db = new Database(dbPath);
  db.pragma("journal_mode = WAL");
  db.exec(`
    CREATE TABLE IF NOT EXISTS review_drafts (
      id TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      content TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'draft',
      suggestion TEXT,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS review_discards (
      id TEXT PRIMARY KEY,
      revision INTEGER NOT NULL
    );
  `);
  return db;
}

export function getDraft(dbPath: string, id: string): ReviewDraft | null {
  const db = openReviewDb(dbPath);
  try {
    const row = db
      .prepare("SELECT * FROM review_drafts WHERE id = ?")
      .get(storageId(dbPath,id)) as
      | { id: string; kind: string; content: string; status: string; suggestion: string | null; updated_at: string }
      | undefined;
    if (!row) return null;
    return {
      id,
      kind: row.kind === "year" ? "year" : row.kind === "month" ? "month" : "week",
      content: row.content,
      status: row.status === "confirmed" ? "confirmed" : "draft",
      suggestion: row.suggestion,
      updatedAt: row.updated_at,
    };
  } finally {
    db.close();
  }
}

export function saveDraft(
  dbPath: string,
  id: string,
  kind: ReviewKind,
  content: string,
  onlyIfMissingAtRevision?: number,
): void {
  id=storageId(dbPath,id);
  const db = openReviewDb(dbPath);
  try {
    if (onlyIfMissingAtRevision !== undefined) {
      db.prepare(`INSERT OR IGNORE INTO review_drafts (id, kind, content, status, updated_at)
        SELECT ?, ?, ?, 'draft', ? WHERE COALESCE((SELECT revision FROM review_discards WHERE id = ?), 0) = ?`)
        .run(id, kind, content, new Date().toISOString(), id, onlyIfMissingAtRevision);
      return;
    }
    db.prepare(
      `INSERT INTO review_drafts (id, kind, content, status, updated_at)
       VALUES (?, ?, ?, 'draft', ?)
       ON CONFLICT(id) DO UPDATE SET content = excluded.content,
          kind = excluded.kind, status = 'draft', suggestion = NULL,
           updated_at = excluded.updated_at
        WHERE review_drafts.status = 'draft'`
    ).run(id, kind, content, new Date().toISOString());
  } finally {
    db.close();
  }
}

/** Retained separately so automatic drafting cannot undo a user's discard. */
export function discardRevision(dbPath: string, id: string): number {
  id=storageId(dbPath,id);
  const db = openReviewDb(dbPath);
  try {
    const row = db.prepare("SELECT revision FROM review_discards WHERE id = ?")
      .get(id) as { revision: number } | undefined;
    return row?.revision ?? 0;
  } finally {
    db.close();
  }
}

export function discardDraft(dbPath: string, id: string, includeConfirmed = false): void {
  id=storageId(dbPath,id);
  const db = openReviewDb(dbPath);
  try {
    db.transaction(() => {
      db.prepare("DELETE FROM review_drafts WHERE id = ? AND (status = 'draft' OR ?)").run(id, Number(includeConfirmed));
      db.prepare(`INSERT INTO review_discards (id, revision) VALUES (?, 1)
        ON CONFLICT(id) DO UPDATE SET revision = revision + 1`).run(id);
    })();
  } finally {
    db.close();
  }
}

export function setReviewSuggestion(dbPath: string, id: string, revision: number, content: string, raw: string): boolean {
  id=storageId(dbPath,id);
  const db = openReviewDb(dbPath);
  try {
    return db.prepare(`UPDATE review_drafts SET suggestion = ?
      WHERE id = ? AND status = 'confirmed' AND content = ?
      AND COALESCE((SELECT revision FROM review_discards WHERE id = ?), 0) = ?`)
      .run(raw, id, content, id, revision).changes === 1;
  } finally {
    db.close();
  }
}

export function markConfirmed(
  dbPath: string,
  id: string,
  content: string,
  suggestion: string | null
): void {
  const kind: ReviewKind = id.includes("-W") ? "week" : id.includes("-") ? "month" : "year";
  id=storageId(dbPath,id);
  const db = openReviewDb(dbPath);
  try {
    db.prepare(
      `INSERT INTO review_drafts (id, kind, content, status, suggestion, updated_at)
       VALUES (?, ?, ?, 'confirmed', ?, ?)
       ON CONFLICT(id) DO UPDATE SET content = excluded.content,
         status = 'confirmed', suggestion = excluded.suggestion,
         updated_at = excluded.updated_at`
    ).run(id, kind, content, suggestion, new Date().toISOString());
  } finally {
    db.close();
  }
}
