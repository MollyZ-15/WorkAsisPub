import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { VaultStore } from "@/lib/vault/store";
import { getAiEnabled } from "@/lib/settings/ai";
import { desktopSdkEnabled, desktopSdkConfiguration, desktopSdkFingerprint } from "./desktop-sdk";
import { getGateway, type AgentGateway } from "@/lib/agent/gateway";
import {
  buildEncouragementContext,
  type EncouragementContext,
} from "./encouragement-context";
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
};

const running = new Map<string, EncouragementRun>();

async function* readRun(run: EncouragementRun): AsyncIterable<string> {
  let offset = 0;
  for (;;) {
    const updated = run.update.promise;
    while (offset < run.chunks.length) yield run.chunks[offset++];
    if (run.failure) throw run.failure.error;
    if (run.finished) return;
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
export async function streamDailyEncouragement(
  store: VaultStore,
  indexDb: string,
  appDb: string,
  today: string,
  gateway: AgentGateway = getGateway()
): Promise<AsyncIterable<string> | null> {
  if (!aiEncouragementActive(appDb)) return null;

  const context = await buildEncouragementContext(store, indexDb, today);
  const template = await loadPromptTemplate(store, "encouragement");
  const rendered = renderPrompt(template, promptVars(context, today));
  const prompt = template.includes("{{today}}") ? rendered : `${rendered}\n\n当前日期：${today}`;
  const fp = createHash("sha256").update(JSON.stringify([store.rootPath, today, prompt, desktopSdkEnabled() ? desktopSdkFingerprint() : null])).digest("hex");
  const runKey = JSON.stringify([appDb, fp]);
  const active = running.get(runKey);
  if (active) return readRun(active);

  if (getMeta(appDb, "cache") === fp) {
    const cached = getMeta(appDb, "text");
    if (cached === null) return null;
    return (async function* () {
      yield cached;
    })();
  }
  if (attemptedRecently(appDb, fp)) return null;
  setMeta(appDb, "attempt", fp);
  setMeta(appDb, "attemptAt", new Date().toISOString());

  const run: EncouragementRun = { chunks: [], update: Promise.withResolvers(), finished: false };
  running.set(runKey, run);
  void (async () => {
    try {
      // Reuse same-day revisions within this vault, without carrying yesterday’s conversation.
      for await (const chunk of gateway.chat(`encouragement:${today}`, prompt)) {
        run.chunks.push(chunk);
        run.update.resolve();
        run.update = Promise.withResolvers();
      }
      const text = run.chunks.join("").trim();
      if (text === "") return;
      setMeta(appDb, "text", text);
      setMeta(appDb, "cache", fp);
    } catch (error) {
      run.failure = { error };
    } finally {
      run.finished = true;
      run.update.resolve();
      running.delete(runKey);
    }
  })();
  return readRun(run);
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
