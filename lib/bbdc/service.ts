import Database from "better-sqlite3";
import { existsSync, mkdirSync, realpathSync } from "node:fs";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { VaultStore } from "../vault/store";
import { applyFact } from "../vault/intake";
import { readHabitDefs } from "../habits/definitions";
import { readQuantityDefs } from "../quantities/definitions";
import { isEntityId } from "../identity";
import { BbdcError, readRemote, shanghaiDate, validDate, type Remote } from "./client";
import type { Binding } from "./ledger";
import { parseUserId, readNative } from "./native";

const INTERVAL = 30 * 60_000;
const fingerprint = (value: string) => createHash("sha256").update(value).digest("hex");
const credentialIdentity = (cookie: string) => fingerprint(JSON.stringify([cookie, process.env.BBDC_GATEWAY_URL ?? ""]));
const identity = (state: State) => state.userId ? fingerprint(`native:${state.userId}`) : credentialIdentity(state.cookie!);
const vaultIdentity = (root: string) => fingerprint(existsSync(root) ? realpathSync(root) : path.resolve(root));
type Bound = Binding & { vault: string; credential: string; remoteAccount: string | null; since: string };
type Preview = Remote & { token: string; at: number; credential: string; vault: string };
type State = {
  mapping?: { habit: string; quantity: string; vault: string; effectiveFrom: string | null };
  userId?: string; cookie?: string; disconnected?: boolean; binding?: Bound; preview?: Preview;
  paused?: boolean; failure?: string; message?: string; failures?: number;
  nextAttemptAt?: string; lastSuccessAt?: string; lastAttemptAt?: string;
};
export class BindingError extends Error {
  constructor(public code: "invalid_binding" | "habit_unavailable", message: string) { super(message); }
}
const shared = globalThis as typeof globalThis & { workasisBbdcLocks?: Set<string> };
const locks = shared.workasisBbdcLocks ??= new Set<string>();

/** One Node process, one shared app DB. GET opens existing SQLite read-only. */
export class BbdcService {
  constructor(private db: string, private root: string, private index: string,
    private fetchImpl: typeof fetch = fetch, private now = () => new Date(),
    private currentRoot: () => string = () => root) {}

  private read(): State {
    if (!existsSync(this.db)) return {};
    const db = new Database(this.db, { readonly: true, fileMustExist: true });
    try {
      if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='bbdc_connection'").get()) return {};
      const row = db.prepare("SELECT data FROM bbdc_connection WHERE id=1").get() as { data: string } | undefined;
      const state: State = row ? JSON.parse(row.data) : {};
      if (state.binding && (!isEntityId(state.binding.habit, "h") || !isEntityId(state.binding.quantity, "q"))) delete state.binding;
      if (state.mapping && (!isEntityId(state.mapping.habit, "h") || !isEntityId(state.mapping.quantity, "q"))) delete state.mapping;
      return state;
    } finally { db.close(); }
  }
  private save(state: State) {
    mkdirSync(path.dirname(path.resolve(this.db)), { recursive: true });
    const db = new Database(this.db);
    try {
      db.pragma("journal_mode = WAL");
      db.exec("CREATE TABLE IF NOT EXISTS bbdc_connection (id INTEGER PRIMARY KEY CHECK(id=1), data TEXT NOT NULL)");
      db.prepare("INSERT OR REPLACE INTO bbdc_connection VALUES (1, ?)").run(JSON.stringify(state));
    } finally { db.close(); }
  }
  private async lock<T>(fn: () => Promise<T>): Promise<T> {
    const key = path.resolve(this.db);
    if (locks.has(key)) throw new Error("不背单词操作正在进行，请稍后重试。");
    locks.add(key);
    try { return await fn(); } finally { locks.delete(key); }
  }
  status() {
    const state = this.read();
    const configured = !!(state.userId || state.cookie) && !state.disconnected;
    const requiresConfirmation = configured && (!state.binding || state.binding.vault !== vaultIdentity(this.root) || state.binding.credential !== identity(state) || state.failure === "identity");
    const mapping = state.mapping?.vault === vaultIdentity(this.root) ? state.mapping : state.binding?.vault === vaultIdentity(this.root) ? { ...state.binding, effectiveFrom: state.binding.since } : null;
    return {
      channel: "bbdc" as const,
      transport: state.userId || !state.cookie ? "native-sid" as const : "custom-gateway" as const,
      upstreamVerified: false,
      verification: configured && !state.failure && (state.preview?.credential === identity(state) || (state.lastSuccessAt && state.binding?.credential === identity(state))) ? state.userId ? "records-distinct-from-anonymous" as const : "gateway-asserted" as const : "unverified" as const,
      binding: mapping ? { habit: mapping.habit, quantity: mapping.quantity, effectiveFrom: mapping.effectiveFrom } : null,
      configured, requiresConfirmation, paused: !!state.paused, running: locks.has(path.resolve(this.db)),
      failure: state.failure ?? null, message: state.failure ? state.message ?? "同步未完成，请检查连接和绑定后重试。" : requiresConfirmation ? "请检测连接并确认账号、vault 和关联习惯后导入。" : state.message ?? "尚未连接；请填写本人用户 ID。",
      lastSuccessAt: state.lastSuccessAt ?? null, lastAttemptAt: state.lastAttemptAt ?? null, nextAttemptAt: state.nextAttemptAt ?? null,
      habit: mapping?.habit ?? null, quantity: mapping?.quantity ?? null,
    };
  }
  private async validateBinding(habit: string, quantity: string) {
    if (!isEntityId(habit, "h") || !isEntityId(quantity, "q")) throw new BindingError("invalid_binding", "绑定必须是有效的习惯与数量。");
    if (!(await readHabitDefs(new VaultStore(this.root))).some(h => h.id === habit && !h.archived && !h.deleted)) throw new BindingError("habit_unavailable", "所选习惯不存在、已归档或已删除，请刷新后重新绑定。");
    if (!(await readQuantityDefs(new VaultStore(this.root))).some(q => q.id === quantity && !q.archived)) throw new BindingError("invalid_binding", "所选数量不存在或已归档，请刷新后重新选择。");
    const { liveQuantitySyncBindings } = await import("../quantities/sync");
    const [managed] = await liveQuantitySyncBindings(new VaultStore(this.root), "bbdc");
    if (managed && managed.id !== quantity) throw new BindingError("invalid_binding", "新学来源已由数量目标接管，不能同时写入另一份数量。");
  }
  bind(input: { habit: string; quantity: string }) {
    return this.lock(async () => {
      await this.validateBinding(input.habit, input.quantity);
      this.assertVault();
      const state = this.read();
      const vault = vaultIdentity(this.root);
      const current = state.mapping?.vault === vault ? state.mapping : state.binding?.vault === vault ? state.binding : undefined;
      if (current?.habit === input.habit && current.quantity === input.quantity) return this.status();
      const effectiveFrom = state.binding?.vault === vault ? shanghaiDate(new Date(this.now().getTime() + 86400_000)) : null;
      state.mapping = { ...input, vault, effectiveFrom };
      if (state.binding?.vault === vault) {
        state.binding = { ...state.binding, ...input, since: [state.binding.since, effectiveFrom!].sort().at(-1)! };
      }
      if (state.failure === "habit_unavailable") {
        state.failure = undefined; state.failures = 0; state.nextAttemptAt = undefined;
        state.paused = !state.binding || state.binding.credential !== identity(state);
      }
      // A stale failure must keep its own message: a bind success text would mask why the light is red.
      if (!state.failure) state.message = effectiveFrom ? "绑定已更新，从次日起生效；历史不变，无需重新认证。" : "绑定已保存；连接并确认导入后生效。";
      this.save(state);
      return this.status();
    });
  }
  configure(cookie: string) {
    return this.lock(async () => {
      if (typeof cookie !== "string" || !cookie.trim() || cookie.length > 8192 || /[\r\n]/.test(cookie)) throw new Error("Cookie 格式无效。");
      const state = this.read();
      delete state.userId;
      state.cookie = cookie.trim(); state.disconnected = false; state.preview = undefined;
      state.paused = true; state.failure = undefined; state.message = "凭据已保存（不回显），请检测连接。";
      this.save(state);
      return this.status();
    });
  }
  configureUserId(input: unknown) {
    return this.lock(async () => {
      const userId = parseUserId(input), state = this.read();
      delete state.cookie; delete state.preview;
      state.userId = userId; state.disconnected = false; state.paused = true;
      state.failure = undefined; state.message = "用户 ID 已保存（不回显），请只读检测并核对每日记录。";
      this.save(state);
      return this.status();
    });
  }
  private remote(state: State) {
    return state.userId ? readNative(state.userId, this.fetchImpl, this.now()) : readRemote(state.cookie!, this.fetchImpl);
  }
  /** Read-only source snapshot. Existing account/vault confirmation remains mandatory. */
  quantitySnapshot() {
    return this.lock(async () => {
      const state = this.read();
      if (!(state.userId || state.cookie) || state.disconnected || !state.binding || state.binding.vault !== vaultIdentity(this.root) || state.binding.credential !== identity(state)) throw new Error("请先在不背单词连接中检测并确认账号归属。");
      this.assertVault();
      const remote = await this.remote(state);
      if (remote.accountId !== state.binding.remoteAccount) throw new Error("不背单词账号已变化，请重新确认。");
      return remote.records;
    });
  }
  disconnect() {
    return this.lock(async () => {
      const state = this.read();
      delete state.cookie; delete state.userId; delete state.preview;
      state.disconnected = true; state.paused = true; state.message = "已断开，历史记录保留。";
      this.save(state);
      return this.status();
    });
  }
  private fail(state: State, error: unknown) {
    if (error instanceof BindingError) {
      state.paused = true; state.failure = error.code; state.message = error.message;
      delete state.preview;
      this.save(state);
      return { success: false as const, error: error.message, failure: error.code, token: null, count: 0, from: null, to: null, accountKnown: false };
    }
    const failure = error instanceof BbdcError ? error : new BbdcError("service");
    state.failure = failure.kind; state.message = failure.message;
    state.failures = (state.failures ?? 0) + 1;
    if (failure.kind === "auth") state.paused = true;
    state.nextAttemptAt = new Date(this.now().getTime() + Math.min(6 * 3600_000, 60_000 * 2 ** Math.min(state.failures - 1, 9))).toISOString();
    delete state.preview;
    this.save(state);
    return { success: false as const, error: failure.message, failure: failure.kind, token: null, count: 0, from: null, to: null, accountKnown: false };
  }
  diagnose() {
    return this.lock(async () => {
      const state = this.read();
      if (!(state.userId || state.cookie) || state.disconnected) throw new Error("请先保存用户 ID。");
      if (state.nextAttemptAt && state.failure && Date.parse(state.nextAttemptAt) > this.now().getTime()) throw new Error("请等待退避时间后重试。");
      state.lastAttemptAt = this.now().toISOString();
      try {
        const remote = await this.remote(state);
        const preview: Preview = { ...remote, token: randomUUID(), at: this.now().getTime(), credential: identity(state), vault: vaultIdentity(this.root) };
        state.preview = preview;
        // A verified stable identity may renew credentials without replaying the initial import.
        if (state.binding && remote.accountId !== null && state.binding.remoteAccount === remote.accountId && state.binding.vault === preview.vault) {
          state.binding.credential = preview.credential; state.paused = state.failure === "habit_unavailable";
        } else state.paused = true;
        // Existing bindings may have failed writes; only a successful write proves recovery.
        if (!state.binding || !state.failure) {
          state.failure = undefined; state.failures = 0; state.message = "只读检测完成；仅覆盖本次实际返回范围。";
        }
        this.save(state);
        return { success: true as const, token: preview.token, records: remote.records, count: remote.records.length, from: remote.records[0]?.date ?? null, to: remote.records.at(-1)?.date ?? null, accountKnown: remote.accountId !== null, error: null, failure: null };
      } catch (error) { return this.fail(state, error); }
    });
  }
  private assertVault() {
    if (vaultIdentity(this.currentRoot()) !== vaultIdentity(this.root)) throw new Error("vault 已切换，请重新确认。");
  }
  private async write(state: State, remote: Remote) {
    const binding = state.binding!;
    const store = new VaultStore(this.root);
    const defs = await readHabitDefs(store);
    if (!defs.some(h => h.id === binding.habit && !h.archived && !h.deleted)) {
      throw new BindingError("habit_unavailable", "关联习惯不存在、已归档或已删除，请重新绑定；已写历史保留。");
    }
    const today = shanghaiDate(this.now());
    const rows = remote.records.filter(r => r.date >= binding.since && r.date <= today);
    this.assertVault();
    try { await applyFact(store, this.index, {
      kind: "quantity", source: "bbdc", id: binding.quantity,
      account: binding.account, habit: binding.habit, rows,
    }); } catch (error) {
      if ((await readHabitDefs(store)).find(h => h.id === binding.habit)?.deleted) {
        throw new BindingError("habit_unavailable", "关联习惯已删除，请重新绑定；已写历史保留。");
      }
      throw error;
    }
    this.assertVault();
    state.lastSuccessAt = this.now().toISOString(); state.nextAttemptAt = new Date(this.now().getTime() + INTERVAL).toISOString();
    state.failure = undefined; state.failures = 0; state.paused = false; state.message = "同步完成；缺失日期保持不变，新学与复习分别保留。";
    this.save(state);
  }
  confirm(input: { token: string; habit: string; quantity: string; since?: string; owner?: string }) {
    return this.lock(async () => {
      const state = this.read(), preview = state.preview;
      if (!preview || !(state.userId || state.cookie) || state.disconnected || input.token !== preview.token || this.now().getTime() - preview.at > 10 * 60_000 || preview.credential !== identity(state) || preview.vault !== vaultIdentity(this.root)) throw new Error("预览已失效，请重新检测。");
      if (typeof input.habit !== "string" || !input.habit.trim()) throw new Error("必须明确选择关联习惯。");
      if (typeof input.quantity !== "string") throw new BindingError("invalid_binding", "必须明确选择写入数量。");
      const quantity = input.quantity;
      await this.validateBinding(input.habit, quantity);
      const since = input.since ?? shanghaiDate(new Date(this.now().getTime() - 29 * 86400_000));
      if (!validDate(since) || since > shanghaiDate(this.now())) throw new Error("导入起始日期无效。");
      const owner = preview.accountId ?? (typeof input.owner === "string" && input.owner.trim().length <= 200 ? input.owner.trim() : "");
      if (!owner) throw new Error("无法识别账号，请明确填写稳定的账号归属标识。");
      this.assertVault();
      const account = fingerprint(`${preview.accountId === null ? "manual" : "remote"}:${owner}`);
      if (state.binding?.account === account && state.binding.vault === preview.vault) {
        if (state.binding.habit !== input.habit || state.binding.quantity !== quantity) throw new Error("绑定已变化，请通过保存绑定修改，再重新检测。确认导入不能修改已有绑定。");
        // Reconfirmation renews credentials, not permission to backdate a binding.
        state.binding.credential = preview.credential;
      } else {
        state.binding = { account, remoteAccount: preview.accountId, habit: input.habit, quantity, vault: preview.vault, credential: preview.credential, since };
        state.mapping = { habit: input.habit, quantity, vault: preview.vault, effectiveFrom: since };
      }
      state.paused = false;
      // Save identity before writes so retries resume the same authority, never increment it.
      this.save(state);
      try { await this.write(state, preview); delete state.preview; this.save(state); }
      catch (error) { this.fail(state, error); if (error instanceof BindingError) throw error; throw new Error("导入未完成；已写历史保留，请重新检测后重试。"); }
      return this.status();
    });
  }
  sync() {
    return this.lock(async () => {
      const state = this.read();
      if (!(state.userId || state.cookie) || state.disconnected || !state.binding) return this.status();
      if (state.binding.vault !== vaultIdentity(this.root)) {
        state.paused = true; state.failure = "identity"; this.save(state); return this.status();
      }
      if (state.paused || state.binding.credential !== identity(state) || (state.nextAttemptAt && Date.parse(state.nextAttemptAt) > this.now().getTime())) return this.status();
      state.lastAttemptAt = this.now().toISOString(); this.save(state);
      try {
        const remote = await this.remote(state);
        if (remote.accountId !== state.binding.remoteAccount) {
          state.paused = true; state.failure = "identity"; state.message = "账号已变化，请重新检测并确认。"; this.save(state); return this.status();
        }
        await this.write(state, remote);
      } catch (error) { this.fail(state, error); }
      return this.status();
    });
  }
}
