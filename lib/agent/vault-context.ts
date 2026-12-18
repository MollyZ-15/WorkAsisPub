import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import { hostname } from "node:os";
import Database from "better-sqlite3";
import { readDomain, type Domain } from "@/lib/mode";
import type { VaultAiStatus } from "@/lib/vault/ai-setup";

export interface VaultContext extends VaultAiStatus {
  root: string;
  generation: string;
  switching: boolean;
  switchOwner?: { token: string; pid: number; host: string };
  phase?: "stopping" | "switching" | "initializing" | "restoring" | "complete" | "error";
}

function transact<T>(file: string, run: (db: Database.Database) => T): T {
  mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  const db = new Database(file);
  try {
    db.pragma("journal_mode = WAL");
    db.exec(`
      CREATE TABLE IF NOT EXISTS ai_vault_context (id INTEGER PRIMARY KEY CHECK(id=1), value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS ai_vault_sessions (id TEXT PRIMARY KEY, generation TEXT NOT NULL, domain TEXT NOT NULL DEFAULT 'life');
      CREATE TABLE IF NOT EXISTS ai_vault_executions (id TEXT PRIMARY KEY, generation TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS ai_vault_execution_owners (id TEXT PRIMARY KEY, owner TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS ai_vault_execution_sessions (id TEXT PRIMARY KEY, session TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS ai_vault_closed_sessions (id TEXT PRIMARY KEY);
    `);
    // 归属列后加：既有库靠 ADD COLUMN 的默认值补齐（'life'），不跑任何 UPDATE 回填。
    const columns = db.prepare("PRAGMA table_info(ai_vault_sessions)").all() as { name: string }[];
    if (!columns.some((column) => column.name === "domain")) {
      db.exec("ALTER TABLE ai_vault_sessions ADD COLUMN domain TEXT NOT NULL DEFAULT 'life'");
    }
    return db.transaction(() => run(db)).immediate();
  } finally { db.close(); }
}

function read(db: Database.Database): VaultContext {
  const row = db.prepare("SELECT value FROM ai_vault_context WHERE id=1").get() as { value: string } | undefined;
  return row ? JSON.parse(row.value) : { root: "", generation: "", switching: false, ready: false, error: "当前目录 AI 尚未初始化" };
}
function write(db: Database.Database, state: VaultContext) {
  db.prepare("INSERT OR REPLACE INTO ai_vault_context VALUES (1, ?)").run(JSON.stringify(state));
}
function available(state: VaultContext) {
  if (state.switching) throw new Error("数据目录切换中，AI 暂停");
  if (!state.ready) throw new Error(state.error ?? "当前目录 AI 初始化失败");
}
function sessionAllowed(db: Database.Database, state: VaultContext, session: string) {
  if (db.prepare("SELECT 1 FROM ai_vault_closed_sessions WHERE id=?").get(session)) throw new Error("会话已关闭，请新建会话");
  const row = db.prepare("SELECT generation FROM ai_vault_sessions WHERE id=?").get(session) as { generation: string } | undefined;
  if (row?.generation !== state.generation) throw new Error("该会话仅供历史查看，请为当前数据目录新建 AI 会话");
}

export function vaultContext(db: string): VaultContext { return transact(db, read); }

export function peekVaultGeneration(file: string): string {
  if (!existsSync(file)) return "";
  const db = new Database(file, { readonly: true });
  try {
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='ai_vault_context'").get()) return "";
    return read(db).generation;
  } finally { db.close(); }
}

export function blockAiSessions(file: string, sessions: string[]): void {
  transact(file, db => { for (const session of sessions) db.prepare("INSERT OR IGNORE INTO ai_vault_closed_sessions VALUES (?)").run(session); });
}

export function acquireVaultWrite(file: string, root: string, generation: string, switchToken?: string): string {
  return transact(file, db => {
    const state = read(db);
    const switchingOwner = state.switching && switchToken && state.switchOwner?.token === switchToken;
    if (!switchingOwner && (state.switching || state.generation !== generation || (state.root && path.resolve(state.root) !== path.resolve(root)))) throw new Error("数据目录已切换或正在切换，请刷新后重试");
    const id = randomUUID();
    db.prepare("INSERT INTO ai_vault_executions VALUES (?, ?)").run(id, generation);
    db.prepare("INSERT INTO ai_vault_execution_owners VALUES (?, 'next-write')").run(id);
    return id;
  });
}

export function beginVaultSwitch(file: string, options: { drain?: boolean } = {}): string {
  return transact(file, (db) => {
    const state = read(db);
    const owner = state.switchOwner;
    // Only ESRCH proves death. Unknown/remote owners and permission errors stay locked.
    if (state.switching && owner?.host === hostname() && Number.isSafeInteger(owner.pid) && owner.pid > 0) {
      try { process.kill(owner.pid, 0); } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ESRCH") state.switching = false;
      }
    }
    if (state.switching || (!options.drain && db.prepare("SELECT 1 FROM ai_vault_executions LIMIT 1").get())) {
      throw new Error("AI 任务执行中或目录正在切换，请等待完成后再保存数据位置");
    }
    const token = randomUUID();
    write(db, { ...state, switching: true, phase: "stopping", switchOwner: { token, pid: process.pid, host: hostname() } });
    return token;
  });
}

export function finishVaultSwitch(file: string, root: string, status: VaultAiStatus, token: string): VaultContext {
  return transact(file, (db) => {
    const old = read(db);
    if (!old.switching || old.switchOwner?.token !== token) throw new Error("Vault switch ownership lost");
    if (db.prepare("SELECT 1 FROM ai_vault_executions LIMIT 1").get()) throw new Error("AI 执行尚未安全结束");
    const state: VaultContext = { ...status, root, generation: old.root === root && old.generation ? old.generation : randomUUID(), switching: false, phase: status.ready ? "complete" : "error" };
    write(db, state);
    return state;
  });
}

export function setVaultSwitchPhase(file: string, token: string, phase: VaultContext["phase"]): void {
  transact(file, db => {
    const state = read(db);
    if (state.switchOwner?.token !== token) throw new Error("Vault switch ownership lost");
    write(db, { ...state, phase });
  });
}

export function cancelVaultSwitch(file: string, token: string): void {
  transact(file, (db) => {
    const state = read(db);
    if (state.switchOwner?.token === token) {
      delete state.switchOwner;
      write(db, { ...state, switching: false });
    }
  });
}

export function acquireAiExecution(file: string, session?: string, owner?: string): string {
  return transact(file, (db) => {
    const state = read(db);
    available(state);
    if (session !== undefined) sessionAllowed(db, state, session);
    const id = randomUUID();
    db.prepare("INSERT INTO ai_vault_executions VALUES (?, ?)").run(id, state.generation);
    if (owner) db.prepare("INSERT INTO ai_vault_execution_owners VALUES (?, ?)").run(id, owner);
    if (session) db.prepare("INSERT INTO ai_vault_execution_sessions VALUES (?, ?)").run(id, session);
    return id;
  });
}

export function releaseAiExecution(file: string, id: string): void {
  transact(file, (db) => {
    db.prepare("DELETE FROM ai_vault_executions WHERE id=?").run(id);
    db.prepare("DELETE FROM ai_vault_execution_owners WHERE id=?").run(id);
    db.prepare("DELETE FROM ai_vault_execution_sessions WHERE id=?").run(id);
  });
}

// Caller must first obtain an authenticated process-tree stop acknowledgement.
export function reclaimRuntimeExecutions(file: string, token: string, instance: string): void {
  transact(file, db => {
    const state = read(db);
    if (!state.switching || state.switchOwner?.token !== token || !instance || instance === "next-write") throw new Error("Invalid recovery owner");
    if (db.prepare("SELECT 1 FROM ai_vault_execution_owners WHERE owner='next-write' LIMIT 1").get()) throw new Error("Next 写入尚未排空");
    db.prepare("DELETE FROM ai_vault_executions WHERE id IN (SELECT id FROM ai_vault_execution_owners WHERE owner=?)").run(instance);
    db.prepare("DELETE FROM ai_vault_execution_owners WHERE owner=?").run(instance);
  });
}

export function activeNextWrites(file: string): number {
  return transact(file, db => (db.prepare("SELECT count(*) AS count FROM ai_vault_execution_owners WHERE owner='next-write'").get() as { count: number }).count);
}

export function activeRuntimeExecutions(file: string): number {
  return transact(file, db => (db.prepare(`SELECT count(*) AS count FROM ai_vault_executions e
    LEFT JOIN ai_vault_execution_owners o ON o.id=e.id
    LEFT JOIN ai_vault_execution_sessions s ON s.id=e.id
    WHERE o.owner IS NULL OR o.owner != 'next-write' OR s.session IS NOT NULL`).get() as { count: number }).count);
}

export function activeSessionWrites(file: string, sessions: string[]): number {
  return transact(file, db => {
    const rows = db.prepare("SELECT s.session FROM ai_vault_execution_sessions s JOIN ai_vault_execution_owners o ON o.id=s.id WHERE o.owner='next-write'").all() as { session: string }[];
    return rows.filter(row => sessions.includes(row.session)).length;
  });
}

export function activeSessionExecutions(file: string, sessions: string[]): number {
  return transact(file, db => (db.prepare("SELECT session FROM ai_vault_execution_sessions").all() as { session: string }[]).filter(row => sessions.includes(row.session)).length);
}

export function activeAiExecutions(file: string): number {
  return transact(file, (db) => (db.prepare("SELECT count(*) AS count FROM ai_vault_executions").get() as { count: number }).count);
}

/** 已知会话的归属；不知道这个会话时返回 undefined（与「读盘缺省即 Life」区分开）。 */
function knownDomain(db: Database.Database, session: string): Domain | undefined {
  const row = db.prepare("SELECT domain FROM ai_vault_sessions WHERE id=?").get(session) as { domain?: string | null } | undefined;
  return row === undefined ? undefined : readDomain(row.domain);
}

/**
 * 一个原生会话的归属。未知会话一律 Life——引入归属之前的会话都是生活侧的
 * （design.md D3：不迁移、缺省即 Life）。取上下文时按它选规则文档。
 */
export function sessionDomain(file: string, session: string): Domain {
  return transact(file, (db) => knownDomain(db, session) ?? "life");
}

/**
 * 补记一个已绑定会话的归属。
 *
 * 用途是应用侧自己发起的会话（`AgentGateway.chat`，无浏览器参与）：那条路径
 * 上原生会话由服务端调用创建，没有代理转达的模式，所以建好之后由应用补写。
 * 浏览器发起的会话不走这里——它们的归属在 bind 时就随请求一起落下了。
 *
 * 会话行不存在时是空操作：那种情况下 `assertAiSession` 本来就会拒绝取上下文，
 * 没必要在这里再抛一次。
 */
export function setSessionDomain(file: string, session: string, domain: Domain): void {
  transact(file, (db) => {
    db.prepare("UPDATE ai_vault_sessions SET domain=? WHERE id=?").run(domain, session);
  });
}

export interface BindSessionOptions {
  /** 归属由发起该会话的入口决定；缺省 Life。 */
  domain?: Domain;
  /** fork：继承来源会话的归属，不按 fork 那一刻的模式重判。 */
  inheritFrom?: string;
}

export function bindAiSession(file: string, lease: string, session: string, options: BindSessionOptions = {}): void {
  transact(file, (db) => {
    const row = db.prepare("SELECT generation FROM ai_vault_executions WHERE id=?").get(lease) as { generation: string } | undefined;
    if (!row) throw new Error("AI execution admission missing");
    const parent = db.prepare("SELECT session FROM ai_vault_execution_sessions WHERE id=?").get(lease) as { session: string } | undefined;
    if (parent && db.prepare("SELECT 1 FROM ai_vault_closed_sessions WHERE id=?").get(parent.session)) {
      db.prepare("INSERT OR IGNORE INTO ai_vault_closed_sessions VALUES (?)").run(session);
    }
    const existing = db.prepare("SELECT generation FROM ai_vault_sessions WHERE id=?").get(session) as { generation: string } | undefined;
    if (existing && existing.generation !== row.generation) throw new Error("Cannot rebind historical AI session");
    const inherited = options.inheritFrom === undefined ? undefined : knownDomain(db, options.inheritFrom);
    db.prepare("INSERT OR IGNORE INTO ai_vault_sessions (id, generation, domain) VALUES (?, ?, ?)")
      .run(session, row.generation, inherited ?? readDomain(options.domain));
  });
}

export function assertAiSession(file: string, session: string): VaultContext {
  return transact(file, (db) => {
    const state = read(db);
    available(state);
    sessionAllowed(db, state, session);
    return state;
  });
}
