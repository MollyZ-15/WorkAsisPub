import { executeTaskbookMutation } from "@/lib/taskbook/execute";
import dayjs from "dayjs";
import { VaultStore } from "@/lib/vault/store";
import { DailyNotes } from "@/lib/vault/daily";
import { applyFact, retractFact } from "@/lib/vault/intake";
import { habitStats, type StatsRange } from "@/lib/stats/habits";
import { habitsView } from "@/lib/habits/view";
import { listGoals } from "@/lib/goals/goals";
import { createEntityId } from "@/lib/identity";
import { datesOfWeek } from "@/lib/dates";
import { mutateTaskbook, readTaskbook } from "@/lib/taskbook/store";
import type { Schedule, TaskPlan, TaskState } from "@/lib/taskbook/types";
import { mutateTravel, readTravel, visibleTravel } from "@/lib/travel/store";
import { regionsById, searchRegions } from "@/lib/travel/catalog";
import { travelSummary } from "@/lib/travel/types";
import { isValidDate } from "@/lib/date";
import type { Region } from "@/lib/travel/types";
import { vaultPath, dbPath } from "@/lib/env";
import type { AgentTool } from "./gateway";
import type { Domain } from "@/lib/mode";

/**
 * 工具的适用域(work-life-parity D8):未标注两域通用;life-only 工具
 * (习惯/数量/日记/旅行/统计)对 work 会话既不注册也不可执行——
 * work 的 AI 碰不到 life 数据,反过来也一样。
 */
const LIFE_ONLY = new Set([
  "check_habit",
  "uncheck_habit",
  "add_quantity",
  "append_note",
  "add_travel_visit",
  "query_travel",
  "remove_travel_visit",
  "query_stats",
]);

/**
 * AI 工具集(spec §4.8):每个工具的 run 都在 Next.js 进程内直接调
 * 单写者模块——AI 不直接碰文件。dsh 侧插件回调
 * /api/internal/agent-tools 执行(共享密钥鉴权;run 不跨进程,只传描述)。
 */

function today(): string {
  return dayjs().format("YYYY-MM-DD");
}

function store(): VaultStore {
  return new VaultStore(vaultPath());
}

function resolveDate(args: Record<string, unknown>): string {
  return typeof args.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(args.date)
    ? args.date
    : today();
}

const WEEKDAY_CN: Record<string, number> = {
  一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 日: 0, 天: 0,
};

/**
 * 自然语言日期解析(以 today 为锚):
 * 今天/今晚、明天/明晚/明早、后天、大后天、昨天/昨晚、
 * 周X/星期X(最近一次,今天已过该星期则取下周)、YYYY-MM-DD、M月D日、M/D。
 */
export function parseDateHint(text: string, anchor?: string): string | null {
  const base = dayjs(anchor ?? today());
  if (/大后天/.test(text)) return base.add(3, "day").format("YYYY-MM-DD");
  if (/后天/.test(text)) return base.add(2, "day").format("YYYY-MM-DD");
  if (/明[天晚早]/.test(text)) return base.add(1, "day").format("YYYY-MM-DD");
  if (/今[天晚早]/.test(text)) return base.format("YYYY-MM-DD");
  if (/昨[天晚早]/.test(text)) return base.subtract(1, "day").format("YYYY-MM-DD");
  const iso = /(\d{4})-(\d{1,2})-(\d{1,2})/.exec(text);
  if (iso) {
    const d = dayjs(`${iso[1]}-${iso[2].padStart(2, "0")}-${iso[3].padStart(2, "0")}`);
    return d.isValid() ? d.format("YYYY-MM-DD") : null;
  }
  const cn = /(\d{1,2})\s*月\s*(\d{1,2})\s*[日号]?/.exec(text);
  if (cn) {
    const d = dayjs(`${base.year()}-${cn[1].padStart(2, "0")}-${cn[2].padStart(2, "0")}`);
    return d.isValid() ? d.format("YYYY-MM-DD") : null;
  }
  const slash = /(\d{1,2})\/(\d{1,2})/.exec(text);
  if (slash) {
    const d = dayjs(`${base.year()}-${slash[1].padStart(2, "0")}-${slash[2].padStart(2, "0")}`);
    return d.isValid() ? d.format("YYYY-MM-DD") : null;
  }
  const week = /(?:周|星期)([一二三四五六日天])/.exec(text);
  if (week) {
    const target = WEEKDAY_CN[week[1]];
    let diff = target - base.day();
    if (diff < 0) diff += 7; // 本周已过 → 下周
    return base.add(diff, "day").format("YYYY-MM-DD");
  }
  return null;
}

/** 旧计划档 id → taskbook 排期;inbox → 冒险池(返回 null 排期)。 */
function scheduleFor(id: string): Schedule | null | "inbox" {
  if (id === "inbox") return "inbox";
  if (/^\d{4}-\d{2}-\d{2}$/.test(id)) return { precision: "day", start: id, end: id };
  if (/^\d{4}-\d{2}$/.test(id)) return { precision: "month", start: id, end: id };
  if (/^\d{4}-\d{2}-W\d+$/.test(id)) {
    const days = datesOfWeek(id);
    if (days.length === 0) return null;
    return { precision: "day", start: days[0], end: days[days.length - 1] };
  }
  return null;
}

/** 在 taskbook 中按档 id + content/index 定位计划。 */
async function locatePlan(
  s: VaultStore,
  id: string,
  args: Record<string, unknown>,
  domain: Domain
): Promise<{ snapshotEtag: string; plan: TaskPlan }> {
  const schedule = scheduleFor(id);
  if (schedule === null) throw new Error(`非法的计划 id: ${id}`);
  const snapshot = await readTaskbook(s, domain);
  const inScope = schedule === "inbox"
    ? snapshot.document.plans.filter((p) => p.inPool)
    : snapshot.document.plans.filter((p) => {
        if (p.inPool) return false;
        if (schedule.precision === "day")
          return p.schedule.precision === "day" && p.schedule.start <= schedule.end && p.schedule.end >= schedule.start;
        if (schedule.precision === "month")
          return p.schedule.precision === "month" && p.schedule.start <= schedule.end && p.schedule.end >= schedule.start;
        return false;
      });
  const content = typeof args.content === "string" ? args.content.trim() : "";
  const index = typeof args.index === "number" && Number.isInteger(args.index) ? args.index : undefined;
  const plan =
    index !== undefined
      ? inScope[index]
      : content !== ""
        ? inScope.find((p) => p.title === content)
        : undefined;
  if (!plan) throw new Error("未找到计划条目");
  return { snapshotEtag: snapshot.etag, plan };
}

/** 以 read-then-write 应用一条 taskbook 命令(agent 工具不走 HTTP)。 */
async function applyCommand(s: VaultStore, command: Parameters<typeof mutateTaskbook>[1]["command"], expectedEtag?: string, domain: Domain = "life"): Promise<void> {
  const etag = expectedEtag ?? (await readTaskbook(s, domain)).etag;
  // work 域禁用 caldav 映射(null);life 保持默认(tryAppDbPath)
  await executeTaskbookMutation(s, { operationId: crypto.randomUUID(), expectedEtag: etag, command }, domain);
}

function str(args: Record<string, unknown>, key: string): string {
  const v = args[key];
  if (typeof v !== "string" || v.trim() === "") {
    throw new Error(`缺少参数 ${key}`);
  }
  return v.trim();
}

/** 旅行地区解析:regionId 精确命中或目录唯一命中才算数,否则返回候选让 AI 确认。 */
function resolveRegion(query: string): { region: Region } | { matches: Region[] } {
  const direct = regionsById.get(query);
  if (direct) return { region: direct };
  const hits = searchRegions(query.slice(0, 200));
  if (hits.length === 1 && hits[0]) return { region: hits[0] };
  return { matches: hits.slice(0, 5) };
}

function regionBrief(r: Region) {
  return { regionId: r.id, name: r.name, country: r.countryName };
}

function travelDate(args: Record<string, unknown>): string | undefined {
  const v = args.date;
  if (v === undefined || v === "") return undefined;
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v) || !isValidDate(v))
    throw new Error("date 须为 YYYY-MM-DD");
  return v;
}

function num(args: Record<string, unknown>, key: string, { min }: { min?: number } = {}): number {
  const v = args[key];
  if (typeof v !== "number" || !Number.isFinite(v) || (min !== undefined && v < min)) {
    throw new Error(`非法参数 ${key}`);
  }
  return v;
}

// 每次调用按域构建:domain 被各工具的 run 闭包捕获,AgentTool 形状不变
export function agentTools(domain: Domain = "life"): AgentTool[] {
  const tools: AgentTool[] = [
    {
      name: "check_habit",
      description: "给某习惯打卡(可带备注,可补记过去日期)",
      parameters: {
        type: "object",
        properties: {
          habit: { type: "string", description: "Habit ID (h_ plus 8 characters), from query_stats; never a display name" },
          date: { type: "string", description: "YYYY-MM-DD,缺省今天" },
          note: { type: "string", description: "打卡备注,可选" },
          operationId: { type: "string", description: "Stable ID for this write; reuse when retrying" },
          expected: { type: "boolean", description: "Last observed completion value" },
        },
        required: ["habit"],
      },
      async run(args) {
        const date = resolveDate(args);
        const habit = str(args, "habit");
        const note = typeof args.note === "string" ? args.note : undefined;
        await applyFact(store(), dbPath(), { kind: "habit", id: habit, date, done: true, note,
          operationId: args.operationId as string | undefined, expected: args.expected as boolean | undefined });
        return { ok: true, date, habit, done: true };
      },
    },
    {
      name: "uncheck_habit",
      description: "取消某习惯某天的打卡",
      parameters: {
        type: "object",
        properties: {
          habit: { type: "string" },
          operationId: { type: "string", description: "Stable ID for this write; reuse when retrying" },
          expected: { type: "boolean", description: "Last observed completion value" },
          date: { type: "string", description: "YYYY-MM-DD,缺省今天" },
        },
        required: ["habit"],
      },
      async run(args) {
        const date = resolveDate(args);
        const habit = str(args, "habit");
        await retractFact(store(), dbPath(), { kind: "habit", id: habit, date,
          operationId: args.operationId as string | undefined, expected: args.expected as boolean | undefined });
        return { ok: true, date, habit, done: false };
      },
    },
    {
      name: "add_quantity",
      description:
        "数量型记录；默认补报，不与同日不背单词远端权威数量相加。用户明确额外学习时传 mode=extra。",
      parameters: {
        type: "object",
        properties: {
          name: { type: "string", description: "Quantity ID (q_ plus 8 characters), never a display name" },
          operationId: { type: "string", description: "Stable ID for this write; reuse when retrying" },
          expected: { type: "number", description: "Last observed daily total" },
          value: { type: "number", description: "本次数量(累加)" },
          mode: { type: "string", enum: ["supplement", "extra"], description: "默认 supplement 补报；仅明确额外学习用 extra" },
          date: { type: "string", description: "YYYY-MM-DD,缺省今天" },
        },
        required: ["name", "value"],
      },
      async run(args) {
        const date = resolveDate(args);
        const name = str(args, "name");
        const value = typeof args.value === "number" ? args.value : NaN;
        if (!Number.isFinite(value)) throw new Error("value 须为数字");
        if (args.mode !== undefined && args.mode !== "supplement" && args.mode !== "extra") throw new Error("Invalid quantity mode");
        const result = await applyFact(store(), dbPath(), {
          kind: "quantity", id: name, date, value,
          operationId: args.operationId as string | undefined, expected: args.expected as number | undefined,
          mode: args.mode === "extra" ? "extra" : "supplement",
        });
        return { ok: true, date, name, total: result.total, checkedHabits: result.checkedHabits ?? [] };
      },
    },
    {
      name: "add_plan_item",
      description: "往任务书追加计划(id: 日期/周id/月id 排期,inbox 进冒险池;goal 关联目标)",
      parameters: {
        type: "object",
        properties: {
          id: { type: "string", description: "YYYY-MM-DD / YYYY-MM-Wn / YYYY-MM / inbox" },
          content: { type: "string" },
          goal: { type: "string", description: "关联目标名,可选" },
          amount: { type: "number", description: "数量型目标任务的非负数量(可为 0),其他目标勿填" },
        },
        required: ["id", "content"],
      },
      async run(args) {
        const id = str(args, "id");
        const schedule = scheduleFor(id);
        if (schedule === null) throw new Error(`非法的计划 id: ${id}`);
        const title = str(args, "content");
        const s = store();
        let goalRef: TaskPlan["goal"] = null;
        if (typeof args.goal === "string" && args.goal.trim() !== "") {
          const goalName = args.goal.trim();
          const { goals } = await listGoals(s, domain);
          const goal = goals.find((g) => g.title === goalName || g.rel === goalName);
          if (!goal) throw new Error(`未找到目标: ${goalName}`);
          goalRef = { rel: goal.rel, ...(goal.taskbookGoalId ? { id: goal.taskbookGoalId } : {}) };
        }
        await applyCommand(s, {
          kind: "create",
          plan: {
            id: createEntityId("t"),
            goal: goalRef,
            parentId: null,
            title,
            notes: "",
            schedule: schedule === "inbox" ? { precision: "none" } : schedule,
            state: "todo",
            ...(args.amount !== undefined ? { amount: num(args, "amount", { min: 0 }) } : {}),
            ...(schedule === "inbox" ? { origin: "quick" as const, inPool: true } : {}),
          },
        }, undefined, domain);
        return { ok: true, id, content: title };
      },
    },
    {
      name: "toggle_plan_item",
      description: "完成/重新打开任务书计划条目,按档 id 内 content 或 index 定位",
      parameters: {
        type: "object",
        properties: {
          id: { type: "string", description: "条目所在档 id" },
          content: { type: "string", description: "条目文本(定位用)" },
          index: { type: "number", description: "条目序号(定位用)" },
          state: { type: "string", enum: ["todo", "done"] },
        },
        required: ["id", "state"],
      },
      async run(args) {
        const id = str(args, "id");
        const state = str(args, "state") as TaskState;
        const s = store();
        const { snapshotEtag, plan } = await locatePlan(s, id, args, domain);
        await applyCommand(s, { kind: "state", id: plan.id, state }, snapshotEtag, domain);
        return { ok: true, id, state };
      },
    },
    {
      name: "quick_add_inbox",
      description:
        "收集箱随手记;文本含自然语言日期(如「明晚拿快递」)时条目带 @日期 标记,date 参数可显式指定",
      parameters: {
        type: "object",
        properties: {
          text: { type: "string" },
          date: { type: "string", description: "YYYY-MM-DD,缺省从文本解析" },
        },
        required: ["text"],
      },
      async run(args) {
        const text = str(args, "text");
        const date =
          typeof args.date === "string" &&
          /^\d{4}-\d{2}-\d{2}$/.test(args.date)
            ? args.date
            : parseDateHint(text);
        const s = store();
        await applyCommand(s, {
          kind: "create",
          plan: {
            id: createEntityId("t"),
            goal: null,
            parentId: null,
            title: text,
            notes: date !== null ? `@${date}` : "",
            schedule: { precision: "none" },
            state: "todo",
            origin: "quick",
            inPool: true,
          },
        }, undefined, domain);
        return { ok: true, content: date !== null ? `${text} @${date}` : text, date };
      },
    },
    {
      name: "move_item_to_day",
      description: "把任务书计划条目改期到某天",
      parameters: {
        type: "object",
        properties: {
          fromId: { type: "string", description: "来源档 id(含 inbox)" },
          toDate: { type: "string", description: "目标日期 YYYY-MM-DD" },
          content: { type: "string" },
          index: { type: "number" },
        },
        required: ["fromId", "toDate"],
      },
      async run(args) {
        const fromId = str(args, "fromId");
        const toDate = str(args, "toDate");
        if (!/^\d{4}-\d{2}-\d{2}$/.test(toDate)) {
          throw new Error("toDate 须为 YYYY-MM-DD");
        }
        const s = store();
        const { snapshotEtag, plan } = await locatePlan(s, fromId, args, domain);
        const day = { precision: "day" as const, start: toDate, end: toDate };
        await applyCommand(s, plan.inPool
          ? { kind: "claim", id: plan.id, schedule: day, goal: null }
          : { kind: "schedule", changes: [{ id: plan.id, schedule: day }] },
          snapshotEtag, domain);
        return { ok: true, fromId, toDate, content: plan.title };
      },
    },
    {
      name: "append_note",
      description: "往某天的生活小记追加一条文本",
      parameters: {
        type: "object",
        properties: {
          text: { type: "string" },
          date: { type: "string", description: "YYYY-MM-DD,缺省今天" },
        },
        required: ["text"],
      },
      async run(args) {
        const date = resolveDate(args);
        await new DailyNotes(store()).appendNote(date, str(args, "text"));
        return { ok: true, date };
      },
    },
    {
      name: "add_travel_visit",
      description:
        "点亮旅行足迹:用户明确说去过某省/州时直接记录。地区只支持省/州级(不支持城市,不能用国家代替);地区有歧义时不写入,返回候选,与用户确认后用 regionId 重试",
      parameters: {
        type: "object",
        properties: {
          region: { type: "string", description: "省/州名称(如 浙江、California)或 regionId" },
          date: { type: "string", description: "到访日期 YYYY-MM-DD,不知道可省略" },
          note: { type: "string", description: "这段旅行的回忆,可选" },
          operationId: { type: "string", description: "Stable ID for this write; reuse when retrying" },
        },
        required: ["region"],
      },
      async run(args) {
        const resolved = resolveRegion(str(args, "region"));
        if (!("region" in resolved))
          return {
            ok: false,
            message: resolved.matches.length
              ? "地区不唯一,请与用户确认后用 regionId 重试"
              : "目录中没有匹配地区;只收录省/州级,城市与国家不可用",
            matches: resolved.matches.map(regionBrief),
          };
        const date = travelDate(args);
        const note = typeof args.note === "string" ? args.note : undefined;
        await mutateTravel(store(), {
          action: "add",
          operationId:
            typeof args.operationId === "string" && args.operationId
              ? args.operationId
              : crypto.randomUUID(),
          regionId: resolved.region.id,
          date,
          note,
        });
        return { ok: true, ...regionBrief(resolved.region), date: date ?? "" };
      },
    },
    {
      name: "query_travel",
      description:
        "查旅行足迹:累计省/州数与国家数、最近到访、近期足迹列表、待确认的候选足迹",
      parameters: { type: "object", properties: {} },
      async run() {
        const { visits, candidates } = await visibleTravel(store());
        const summary = travelSummary(visits);
        const name = (id: string) => regionsById.get(id)?.name ?? id;
        const key = (v: { date: string; recordedAt: string }) =>
          v.date || v.recordedAt.slice(0, 10);
        const recent = [...visits]
          .sort((a, b) => key(b).localeCompare(key(a)))
          .slice(0, 10);
        return {
          regions: summary.regions,
          countries: summary.countries,
          latest: summary.latest
            ? { region: name(summary.latest.regionId), date: summary.latest.date }
            : null,
          recentVisits: recent.map((v) => ({
            region: name(v.regionId),
            date: v.date,
            note: v.note.slice(0, 100),
          })),
          pendingCandidates: candidates.map((c) => ({
            region: name(c.regionId),
            date: c.date,
            evidence: c.evidence,
          })),
        };
      },
    },
    {
      name: "remove_travel_visit",
      description:
        "撤销旅行足迹:按地区定位;该地区有多次到访时必须用 date 指明撤哪次",
      parameters: {
        type: "object",
        properties: {
          region: { type: "string", description: "省/州名称或 regionId" },
          date: { type: "string", description: "YYYY-MM-DD;多次到访时必填" },
        },
        required: ["region"],
      },
      async run(args) {
        const resolved = resolveRegion(str(args, "region"));
        if (!("region" in resolved))
          return {
            ok: false,
            message: resolved.matches.length
              ? "地区不唯一,请与用户确认后用 regionId 重试"
              : "目录中没有匹配地区",
            matches: resolved.matches.map(regionBrief),
          };
        const mine = (await readTravel(store())).visits.filter(
          (v) => v.regionId === resolved.region.id,
        );
        const brief = mine.map((v) => ({ date: v.date || "未记日期", note: v.note.slice(0, 50) }));
        if (mine.length === 0)
          return { ok: false, message: `${resolved.region.name} 还没有足迹` };
        const date = travelDate(args);
        let target = mine[0];
        if (date) {
          const found = mine.find((v) => v.date === date);
          if (!found)
            return { ok: false, message: `${resolved.region.name} 没有 ${date} 的到访`, visits: brief };
          target = found;
        } else if (mine.length > 1) {
          return { ok: false, message: "该地区有多次到访,请用 date 指明撤哪次", visits: brief };
        }
        await mutateTravel(store(), {
          action: "delete",
          operationId: crypto.randomUUID(),
          id: target.id,
        });
        return { ok: true, ...regionBrief(resolved.region), date: target.date };
      },
    },
    {
      name: "query_stats",
      description:
        "查统计:指定 habit 返回其打卡率/连续天数/年度次数;缺省返回今日全部习惯状态与连续记录天数",
      parameters: {
        type: "object",
        properties: {
          habit: { type: "string", description: "Habit ID, optional" },
          range: { type: "string", enum: ["month", "quarter", "year"] },
        },
      },
      async run(args) {
        const s = store();
        if (typeof args.habit === "string" && args.habit.trim() !== "") {
          const range: StatsRange =
            args.range === "quarter" || args.range === "year"
              ? args.range
              : "month";
          return habitStats(dbPath(), args.habit.trim(), range, today());
        }
        const habits = await habitsView(s, dbPath(), today());
        return {
          date: today(),
          habits: habits.map((h) => ({
            id: h.id,
            name: h.name,
            doneToday: h.doneToday,
            streak: h.streak,
            monthRate: h.monthRate,
          })),
        };
      },
    },
  ];
  return tools.filter((tool) => domain === "life" || !LIFE_ONLY.has(tool.name));
}

/** 按名查找并执行(供 /api/internal/agent-tools 回调与测试);域不匹配的工具视同不存在。 */
export async function runAgentTool(
  name: string,
  args: Record<string, unknown>,
  domain: Domain = "life"
): Promise<unknown> {
  const tool = agentTools(domain).find((t) => t.name === name);
  if (!tool) throw new Error(domain === "work" && LIFE_ONLY.has(name) ? `工具 ${name} 不属于当前域` : `未知工具: ${name}`);
  return tool.run(args);
}
