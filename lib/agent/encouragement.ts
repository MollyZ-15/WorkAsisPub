import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { VaultStore } from "@/lib/vault/store";
import { desktopSdkEnabled, desktopSdkConfiguration, desktopSdkFingerprint } from "./desktop-sdk";
import { getAiEnabled } from "@/lib/settings/ai";
import { getGateway, type AgentGateway, type NativeTurnProgress } from "@/lib/agent/gateway";
import {
  buildEncouragementContext,
  type EncouragementContext,
} from "./encouragement-context";
import type { StreamEvent } from "./stream-events";
import { loadPromptTemplate, renderPrompt } from "./prompts";

/**
 * 今日鼓励 AI 版(计划三收尾):AI 全局开关开启且后端为真实实现时,
 * 按当天数据摘要懒生成一句鼓励,缓存进 app.db;卡片服务端先渲染规则模板,
 * 客户端拉到 AI 文案后替换。
 *
 * 缓存按数据目录、日期与渲染后的 prompt 失效。只有实际送模型的素材和
 * 指令发生变化才重新生成；同一天不会跨目录沿用文案。
 *
 * 确定性降级(绝不用 mock 冒充):开关关闭 / ENCOURAGEMENT_AUTO=off /
 * mock 后端 / 生成失败或空白 → 返回 null,卡片保留规则模板。
 * 失败按 30 分钟退避记尝试:退避期内同一数据状态不重试,数据变化或退避过后
 * 允许重试(provider 配额恢复、临时故障修复后当天仍能拿到 AI 文案)。
 */

function openMetaDb(dbPath: string): Database.Database {
  if (dbPath !== ":memory:") {
    mkdirSync(path.dirname(path.resolve(dbPath)), { recursive: true });
  }
  const db = new Database(dbPath);
  db.pragma("journal_mode = WAL");
  db.exec(`
    CREATE TABLE IF NOT EXISTS encouragement_meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
  `);
  return db;
}

function getMeta(dbPath: string, key: string): string | null {
  const db = openMetaDb(dbPath);
  try {
    const row = db
      .prepare("SELECT value FROM encouragement_meta WHERE key = ?")
      .get(key) as { value: string } | undefined;
    return row?.value ?? null;
  } finally {
    db.close();
  }
}

function setMeta(dbPath: string, key: string, value: string): void {
  const db = openMetaDb(dbPath);
  try {
    db.prepare(
      `INSERT INTO encouragement_meta (key, value) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`
    ).run(key, value);
  } finally {
    db.close();
  }
}

/** AI 鼓励是否处于激活态:开关开启 + 真实后端 + 未手动关闭。 */
export function aiEncouragementActive(appDb: string): boolean {
  if (process.env.ENCOURAGEMENT_AUTO === "off") return false;
  if ((process.env.AGENT_BACKEND ?? "mock") === "mock") return false;
  return getAiEnabled(appDb) && (!desktopSdkEnabled() || desktopSdkConfiguration().configured);
}

const ATTEMPT_BACKOFF_MS = 30 * 60_000;

type EncouragementRun = {
  chunks: string[];
  update: PromiseWithResolvers<void>;
  finished: boolean;
  failure?: { error: unknown };
  activity?: NativeTurnProgress;
  activityVersion: number;
  result?: string;
};

const running = new Map<string, EncouragementRun>();

function notify(run: EncouragementRun) {
  run.update.resolve();
  run.update = Promise.withResolvers();
}
async function* readRunEvents(run: EncouragementRun): AsyncIterable<StreamEvent<{ text: string }>> {
  let offset = 0;
  let activityVersion = -1;
  for (;;) {
    const updated = run.update.promise;
    if (run.activity && activityVersion !== run.activityVersion) {
      activityVersion = run.activityVersion;
      yield { type: "activity", activity: run.activity };
    }
    while (offset < run.chunks.length) yield { type: "text_delta", text: run.chunks[offset++] };
    if (run.failure) {
      yield { type: "terminal", status: "error", error: "今日鼓励未生成完成，已保留默认文案。" };
      return;
    }
    if (run.finished) {
      yield { type: "terminal", status: "success", result: { text: run.result ?? "" } };
      return;
    }
    await updated;
  }
}

function attemptedRecently(appDb: string, fp: string): boolean {
  if (getMeta(appDb, "attempt") !== fp) return false;
  const at = getMeta(appDb, "attemptAt");
  if (at === null) return true; // 旧格式无时间戳:按退避期内处理(保守)
  const atMs = Date.parse(at);
  return Number.isNaN(atMs) || Date.now() - atMs < ATTEMPT_BACKOFF_MS;
}

function promptVars(c: EncouragementContext, today: string): Record<string, string> {
  const join = (xs: string[]) => xs.join("、") || "无";
  return {
    today,
    nearGoal: c.nearGoal ?? "无",
    doneGoal: c.doneGoal ?? "无",
    habitsDone: join(c.habitsDone),
    habitsTodo: join(c.habitsTodo),
    achievements: join(c.achievements),
    plansToday: join(c.plansToday),
    ddlToday: join(c.ddlToday),
    ddlOverdue: join(c.ddlOverdue),
    books: join(c.books),
    noteExcerpt: c.noteExcerpt === "" ? "还没写小记" : c.noteExcerpt,
  };
}

/**
 * 同一数据指纹共享正在进行的生成，刷新页面也能收到完整流。
 * 已完成的生成命中缓存，生成失败后按指纹退避。
 */
export async function streamDailyEncouragementEvents(
  store: VaultStore,
  indexDb: string,
  appDb: string,
  today: string,
  gateway: AgentGateway = getGateway()
): Promise<AsyncIterable<StreamEvent<{ text: string }>> | null> {
  if (!aiEncouragementActive(appDb)) return null;

  const context = await buildEncouragementContext(store, indexDb, today);
  const template = await loadPromptTemplate(store, "encouragement");
  const rendered = renderPrompt(template, promptVars(context, today));
  const prompt = template.includes("{{today}}") ? rendered : `${rendered}\n\n当前日期：${today}`;
  const fp = createHash("sha256").update(JSON.stringify([store.rootPath, today, prompt, desktopSdkEnabled() ? desktopSdkFingerprint() : null])).digest("hex");
  const runKey = JSON.stringify([appDb, fp]);
  const active = running.get(runKey);
  if (active) return readRunEvents(active);

  if (getMeta(appDb, "cache") === fp) {
    const cached = getMeta(appDb, "text");
    if (cached === null) return null;
    return (async function* (): AsyncGenerator<StreamEvent<{ text: string }>> {
      yield { type: "text_delta", text: cached };
      yield { type: "terminal", status: "success", result: { text: cached } };
    })();
  }
  if (attemptedRecently(appDb, fp)) return null;
  setMeta(appDb, "attempt", fp);
  setMeta(appDb, "attemptAt", new Date().toISOString());

  const run: EncouragementRun = { chunks: [], update: Promise.withResolvers(), finished: false, activityVersion: 0 };
  running.set(runKey, run);
  void (async () => {
    try {
      // Reuse same-day revisions within this vault, without carrying yesterday’s conversation.
      for await (const chunk of gateway.chat(`encouragement:${today}`, prompt, "life", undefined, {
        streamMode: "text",
        onProgress(activity) { run.activity = activity; run.activityVersion++; notify(run); },
      })) {
        run.chunks.push(chunk);
        notify(run);
      }
      const text = run.chunks.join("").trim();
      if (text === "") return;
      run.result = text;
      // The latest fingerprint wins. Older concurrent requests may finish but
      // must not overwrite the cache belonging to a newer data/date snapshot.
      const db = openMetaDb(appDb);
      try {
        db.transaction(() => {
          const attempt = db.prepare("SELECT value FROM encouragement_meta WHERE key='attempt'").get() as { value: string } | undefined;
          if (attempt?.value !== fp) return;
          const set = db.prepare("INSERT INTO encouragement_meta(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value");
          set.run("text", text);
          set.run("cache", fp);
        })();
      } finally { db.close(); }
    } catch (error) {
      run.failure = { error };
    } finally {
      run.finished = true;
      run.update.resolve();
      running.delete(runKey);
    }
  })();
  return readRunEvents(run);
}

/** Legacy direct text consumers keep their API; failures still throw and are not cached. */
export async function streamDailyEncouragement(
  store: VaultStore, indexDb: string, appDb: string, today: string, gateway: AgentGateway = getGateway()
): Promise<AsyncIterable<string> | null> {
  const events = await streamDailyEncouragementEvents(store, indexDb, appDb, today, gateway);
  if (!events) return null;
  return (async function* () {
    for await (const event of events) {
      if (event.type === "text_delta") yield event.text;
      if (event.type === "terminal" && event.status !== "success") throw new Error(event.error);
    }
  })();
}

export async function maybeDailyEncouragement(
  store: VaultStore,
  indexDb: string,
  appDb: string,
  today: string,
  gateway: AgentGateway = getGateway()
): Promise<string | null> {
  const chunks = await streamDailyEncouragement(store, indexDb, appDb, today, gateway);
  if (chunks === null) return null;
  let text = "";
  try {
    for await (const chunk of chunks) text += chunk;
  } catch {
    return null;
  }
  text = text.trim();
  return text === "" ? null : text;
}
