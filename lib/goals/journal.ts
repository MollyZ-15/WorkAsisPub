import dayjs from "dayjs";
import { createHash } from "node:crypto";
import { fromMarkdown } from "mdast-util-from-markdown";
import { AUTOMATIC_HEADING } from "../diary/notes";
import { VaultStore, BlockMissingError } from "../vault/store";
import { DAILY_SKELETON, dailyRel, NotesConflictError } from "../vault/daily";
import { parseGoal } from "./goals";
import { isEntityId } from "../identity";
import { parseFrontmatter } from "../vault/frontmatter";
import { parseJournal, validateMeasurements, type JournalBlock, type Measurement } from "./journal-markdown";
import { readAutomaticProgress, type AutomaticProgress } from "./automatic-progress";
import { ANY_GOAL_LINK, ANY_GOAL_REL } from "../domain-data";
import type { Domain } from "../mode";
import type { DailyFrontmatterSnapshot } from "../vault/daily-snapshot";
import { VaultDocumentCache } from "../vault/document-cache";

export interface JournalEntry extends JournalBlock {
  automatic?: AutomaticProgress;
  revisions: string[];
  createdAt?: string;
  date: string; source: string; editable: boolean; text: string;
  eventId?: string;
  eventType?: string;
  eventStart?: string;
  eventEnd?: string;
}
export interface JournalSeries {
  goalRel?: string;
  name: string; unit: string;
  points: Array<{ date: string; value: number; source: string; start: number; text?: string }>;
}
export interface GoalJournalData { entries: JournalEntry[]; series: JournalSeries[]; sourceRecords: JournalEntry[] }

function notesRange(raw: string) {
  const startMarker = "<!-- workasis:notes:start -->";
  const endMarker = "<!-- workasis:notes:end -->";
  const start = raw.indexOf(startMarker), end = raw.indexOf(endMarker);
  if (start < 0 || end < start || raw.indexOf(startMarker, start + 1) !== -1 || raw.indexOf(endMarker, end + 1) !== -1) return;
  return { start: start + startMarker.length, end };
}

function uniqueId(raw: string, id: string) {
  return [...raw.matchAll(/(?:^|\n)[ \t]*\^([a-zA-Z0-9-]+)[ \t]*(?=\r?\n|$)/g)].filter(m => m[1] === id).length === 1;
}

async function goalFiles(store: VaultStore, rel: string) {
  // 两个域同构复用本管线:生活 Personal/、工作 Work/(见 lib/work/paths.ts)
  if (rel && !/^(Personal|Work)\/Goals\/\d{4}\/[^/\\]+\.md$/.test(rel)) throw new Error("目标路径无效");
  const files = (await store.listFiles(".")).map(file => file.replace(/^\.\//, "")).filter(file => file.endsWith(".md"));
  if (rel && !files.includes(rel)) throw new Error("目标不存在，请保留草稿并重新打开目标");
  return files;
}

function entryFor(raw: string, block: JournalBlock, date: string, source: string, frontmatter = parseFrontmatter(raw).data): JournalEntry {
  const correctedDate = /\n  <!-- workasis:date:(\d{4}-\d{2}-\d{2}) -->/.exec(block.snapshot)?.[1];
  if (correctedDate) { try { dailyRel(correctedDate); date = correctedDate; } catch { /* Keep source date for malformed metadata. */ } }
  const revisions = [...block.snapshot.matchAll(/<!-- workasis:revision:([A-Za-z0-9+/=]+) -->/g)].map(match => Buffer.from(match[1], "base64").toString("utf8"));
  const timestamp = /(?:^|\n)\s*<!-- workasis:created:([^\s]+) -->/.exec(block.snapshot)?.[1];
  const createdAt = timestamp && Number.isFinite(Date.parse(timestamp)) ? timestamp : undefined;
  const eventId = /(?:^|\n)\s*<!-- workasis:event:(e_[A-Za-z0-9_-]{8}) -->/.exec(block.snapshot)?.[1];
  const events = frontmatter.events;
  const linked = Array.isArray(events) ? events.find(e => e?.id === eventId) : undefined;
  const range = notesRange(raw);
  const editable = !!(range && block.simpleList && block.blockId?.startsWith("wa-note-") &&
    uniqueId(raw, block.blockId) && block.start > range.start && block.end < range.end);
  // Only canonical app blocks use the structured editor; handwritten excerpts remain untouched.
  let visible = block.snapshot;
  for (const link of block.links.filter(l => ANY_GOAL_REL.test(l.target)).sort((a, b) => b.start - a.start)) {
    visible = visible.slice(0, link.start - block.start) + visible.slice(link.end - block.start);
  }
  const lines = visible.replace(/\n  <!-- workasis:(?:date|edit):[^\n]+ -->/g, "").replace(/^- /, "").split(/\r?\n/).map((line, i) => i ? line.replace(/^  /, "") : line);
  const text = lines.filter(line => !/^<!-- workasis:revision:[A-Za-z0-9+/=]+ -->$/.test(line.trim()) && !/^<!-- workasis:created:[^\s]+ -->$/.test(line.trim()) && !/^<!-- workasis:event:e_[A-Za-z0-9_-]{8} -->$/.test(line.trim()) && !/^\^wa-note-[a-zA-Z0-9-]+$/.test(line.trim()) &&
    !block.measurements.some(m => line.trim() === `${m.name}:: ${m.value}${m.unit ? ` ${m.unit}` : ""}`)).join("\n").trim();
  return { ...block, revisions, excerpt: text, date, source, editable, text, ...(createdAt ? { createdAt } : {}), ...(eventId ? { eventId, ...(typeof linked?.type === "string" ? { eventType: linked.type } : {}) } : {}) };
}

const journalFiles = new VaultDocumentCache<{ data: Record<string, unknown>; entries: JournalEntry[] }>();
const journalReferences = new VaultDocumentCache<string[]>();

/** Rebuild from current source bytes, with no cached state that could cross vaults. */
export async function readGoalJournal(store: VaultStore, goalRel = "", range: { from?: string; to?: string } = {}, domain: Domain = "life"): Promise<GoalJournalData> {
  if (range.from !== undefined) dailyRel(range.from);
  if (range.to !== undefined) dailyRel(range.to);
  if (range.from && range.to && range.from > range.to) throw new Error("日期范围无效");
  const files = await goalFiles(store, goalRel);
  const linkContext = createHash("sha256").update(JSON.stringify(files)).digest("hex");
  const entries: JournalEntry[] = [];
  const daily: Array<DailyFrontmatterSnapshot[number]> = [];
  const events = new Map<string, { type: string; start: string; end?: string }>();
  // 全局随记按域过滤:work 只出关联 Work 目标的块;life 出无关联与 Personal 关联,
  // 纯 Work 关联的块不漏进 life(两域都关联的块两边都出)。
  const inDomain = (block: JournalBlock): boolean => {
    const work = block.targets.some(t => t.startsWith("Work/Goals/"));
    const personal = block.targets.some(t => t.startsWith("Personal/Goals/"));
    if (domain === "work") return work;
    return (block.blockId?.startsWith("wa-note-") === true || personal) && (!work || personal);
  };
  for (const source of files.filter(file => /^Daily\/\d{4}\/\d{2}\/\d{4}-\d{2}-\d{2}\.md$/.test(file))) {
    const date = source.slice(-13, -3);
    try { if (dailyRel(date) !== source) continue; }
    catch (error) { daily.push({ date, error }); continue; }
    const { data, entries: parsed } = await journalFiles.read(store, source, linkContext, async () => {
      const raw = await store.readFile(source);
      const data = parseFrontmatter(raw).data;
      return {
        data,
        entries: parseJournal(raw, files).map(block => entryFor(raw, block, date, source, data)),
      };
    });
    daily.push({ date, data });
    const facts = data.events;
    for (const e of Array.isArray(facts) ? facts : []) {
      if (e && typeof e.id === "string" && typeof e.type === "string" && typeof e.start === "string" && (!events.has(e.id) || e.start === date)) {
        events.set(e.id, { type: e.type, start: e.start, ...(typeof e.end === "string" ? { end: e.end } : {}) });
      }
    }
    for (const entry of parsed) {
      if ((range.from && entry.date < range.from) || (range.to && entry.date > range.to)) continue;
      if (goalRel ? entry.targets.includes(goalRel) : inDomain(entry)) entries.push({ ...entry });
    }
  }
  // 来源记录同属一域:goalRel 自带域(Work/ 前缀),全局读取用请求域。
  const sourceRecords = await readAutomaticProgress(store, goalRel, range, undefined, goalRel ? (goalRel.startsWith("Work/") ? "work" : "life") : domain, daily);
  entries.sort((a, b) => b.date.localeCompare(a.date) || (Date.parse(b.createdAt ?? "") || 0) - (Date.parse(a.createdAt ?? "") || 0) || b.start - a.start || (a.blockId ?? a.source).localeCompare(b.blockId ?? b.source));
  for (const entry of entries) {
    const event = entry.eventId ? events.get(entry.eventId) : undefined;
    if (event) Object.assign(entry, { eventType: event.type, eventStart: event.start, eventEnd: event.end });
  }
  const series: JournalSeries[] = [];
  for (const entry of [...entries].sort((a, b) => a.date.localeCompare(b.date) || a.start - b.start)) {
    for (const measurement of entry.measurements) {
      let group = series.find(s => s.name === measurement.name && s.unit === measurement.unit);
      if (!group) { group = { name: measurement.name, unit: measurement.unit, points: [] }; series.push(group); }
      group.points.push({ date: entry.date, value: measurement.value, source: entry.source, start: entry.start, text: entry.text });
    }
  }
  return { entries, series, sourceRecords };
}

function canonical(text: string, measurements: Measurement[], link: string, blockId: string, eventId?: string, createdAt?: string) {
  const lines = text.trim().replace(/\r\n/g, "\n").split("\n").map(line =>
    line.replace(/^(\s*)(?=[#>+*`~\-]|\d+[.)]\s)/, "$1\\").replace(/</g, "&lt;"));
  // A separate paragraph prevents multiline code spans or indented code from hiding the link.
  const body = lines.map((line, index) => `${index ? "  " : "- "}${line}`).join("\n") +
    (link ? `${lines.length > 1 ? "\n\n  " : text.trim() ? " " : ""}${link}` : "");
  return `${body}${lines.length > 1 ? "\n" : ""}${measurements.map(m => `\n  ${m.name}:: ${m.value}${m.unit ? ` ${m.unit}` : ""}`).join("")}${eventId ? `\n  <!-- workasis:event:${eventId} -->` : ""}\n  ^${blockId}${createdAt ? `\n  <!-- workasis:created:${createdAt} -->` : ""}`;
}

export async function writeGoalJournal(store: VaultStore, value: unknown): Promise<void> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("随记请求无效");
  const input = value as Record<string, unknown>;
  const { action, date } = input;
  const goalRel = input.goalRel ?? "";
  if (!["create", "edit", "unlink", "delete"].includes(String(action)) || typeof goalRel !== "string" || typeof date !== "string") throw new Error("随记操作无效");
  const source = dailyRel(date);
  if (date > dayjs().format("YYYY-MM-DD")) throw new Error("随记日期不能晚于今天");
  const creating = action === "create";
  if (input.eventId !== undefined && !isEntityId(input.eventId, "e")) throw new Error("事件标识无效");
  const editing = action === "edit";
  const targetDate = input.targetDate;
  const targetGoalRel = input.targetGoalRel;
  if (targetDate !== undefined) {
    if (!editing || typeof targetDate !== "string") throw new Error("随记日期无效");
    dailyRel(targetDate);
    if (targetDate > dayjs().format("YYYY-MM-DD")) throw new Error("随记日期不能晚于今天");
  }
  if (targetGoalRel !== undefined && (!editing || typeof targetGoalRel !== "string" || /[\[\]#|\r\n]/.test(targetGoalRel))) throw new Error("关联目标无效");
  const measurements = creating || editing ? validateMeasurements(input.measurements) : [];
  const text = typeof input.text === "string" ? input.text : "";
  if ((creating || editing) && ((!text.trim() && !measurements.length) || text.length > 20000 || /\n\s*\^wa-note-/.test(text))) throw new Error("请填写文字或至少一个数值，且不要手动填写应用块 ID");
  if (creating && (typeof input.operationId !== "string" || !/^[a-zA-Z0-9-]{1,80}$/.test(input.operationId))) throw new Error("操作标识无效");
  const blockId = creating ? `wa-note-${input.operationId}` : input.blockId;
  if (typeof blockId !== "string" || !/^wa-note-[a-zA-Z0-9-]+$/.test(blockId) || (!creating && typeof input.snapshot !== "string")) throw new Error("原文标识无效，请查看原文");
  const hash = (value: string) => createHash("sha256").update(value).digest("hex");
  const receipt = editing && typeof input.operationId === "string" ? hash(JSON.stringify([input.operationId, date, goalRel, targetDate, targetGoalRel, blockId, input.snapshot, text, measurements])) : undefined;
  await store.updateTextAsync(source, async (current, exists) => {
    const files = await goalFiles(store, goalRel);
    const goal = goalRel ? parseGoal(goalRel, await store.readFile(goalRel)) : undefined;
    if (/[\[\]#|\r\n]/.test(goalRel)) throw new Error("目标文件名不能生成安全链接");
    const alias = goal?.title.replace(/[\[\]|\r\n]/g, " ");
    const link = goalRel ? `[[${goalRel.slice(0, -3)}|${alias}]]` : "";
    const raw = exists ? current : DAILY_SKELETON;
    const range = notesRange(raw);
    if (!range) throw new BlockMissingError(source, "notes");
    const blocks = parseJournal(raw, files);
    const matches = blocks.filter(b => b.blockId === blockId);
    if (creating) {
      for (const file of files.filter(file => file.startsWith("Daily/") && file !== source)) {
        const ids = await journalReferences.read(store, file, "", async () =>
          (await store.readFile(file)).match(/\^wa-note-[a-zA-Z0-9-]+/g) ?? []);
        if (ids.some(id => id.startsWith(`^${blockId}`))) throw new NotesConflictError();
      }
      const createdAt = matches[0] ? entryFor(raw, matches[0], date, source).createdAt : new Date().toISOString();
      const item = canonical(text, measurements, link, blockId, input.eventId as string | undefined, createdAt);
      if (raw.includes(`^${blockId}`)) {
        if (!uniqueId(raw, blockId) || matches.length !== 1 || matches[0].snapshot !== item || !entryFor(raw, matches[0], date, source).editable) throw new NotesConflictError();
        return raw;
      }
      const existing = raw.slice(range.start, range.end);
      const headings = fromMarkdown(existing).children.filter(node => node.type === "heading");
      const automatic = headings.findIndex(node => node.depth === 3 && node.children.length === 1 && node.children[0].type === "text" && node.children[0].value === AUTOMATIC_HEADING);
      // 日记模板不在这里落盘：自动写入只带自己那一节，模板等用户手写时由编辑器预填。
      const withHeading = automatic === -1 ? existing.trimEnd() + `\n\n### ${AUTOMATIC_HEADING}\n\n` : existing;
      const next = automatic === -1 ? undefined : headings.slice(automatic + 1).find(node => node.depth <= 3);
      const insertion = next?.position?.start.offset ?? withHeading.length;
      const prefix = withHeading.slice(0, insertion);
      const separator = prefix.endsWith("\n\n") ? "" : prefix.endsWith("\n") ? "\n" : "\n\n";
      return raw.slice(0, range.start) + prefix + separator + item + "\n\n" + withHeading.slice(insertion) + raw.slice(range.end);
    }
    const block = matches[0];
    if (receipt && matches.length === 1 && entryFor(raw, block, date, source).editable) {
      const marker = /\n  <!-- workasis:edit:([a-f0-9]{64}):([a-f0-9]{64}) -->$/.exec(block.snapshot);
      if (marker?.[1] === receipt && marker[2] === hash(block.snapshot.slice(0, marker.index))) return raw;
    }
    if (matches.length !== 1 || !block || (goalRel ? !block.targets.includes(goalRel) : block.targets.some(target => ANY_GOAL_LINK.test(target))) || block.snapshot !== input.snapshot || !entryFor(raw, block, date, source).editable) throw new NotesConflictError();
    if (action === "unlink" && !goalRel) throw new Error("无目标记录无需解除关联");
    let replacement = "";
    if (action === "unlink") {
      replacement = block.snapshot;
      for (const l of block.links.filter(l => l.target === goalRel).sort((a, b) => b.start - a.start)) {
        replacement = replacement.slice(0, l.start - block.start) + replacement.slice(l.end - block.start);
      }
    } else if (editing) {
      // Hidden goal links remain source metadata, not editable text.
      const supplied = new Set(parseJournal(text, files).flatMap(b => b.targets));
      const changingGoal = targetGoalRel !== undefined && targetGoalRel !== goalRel;
      if (changingGoal && supplied.has(goalRel)) throw new Error("请从文字中移除原关联目标链接");
      const links = block.links.filter(l => ANY_GOAL_REL.test(l.target) && !supplied.has(l.target) && !(changingGoal && l.target === goalRel)).map(l => block.snapshot.slice(l.start - block.start, l.end - block.start));
      if (changingGoal && targetGoalRel) {
        await goalFiles(store, targetGoalRel as string);
        const target = parseGoal(targetGoalRel as string, await store.readFile(targetGoalRel as string));
        if (!block.targets.includes(targetGoalRel as string) && !supplied.has(targetGoalRel as string)) links.push(`[[${(targetGoalRel as string).slice(0, -3)}|${target.title.replace(/[\[\]|\r\n]/g, " ")}]]`);
      }
      const entry = entryFor(raw, block, date, source);
      replacement = canonical(text, measurements, [...new Set(links)].join(" "), blockId, entry.eventId, entry.createdAt);
      if ((targetDate ?? entry.date) !== date) replacement += `\n  <!-- workasis:date:${targetDate ?? entry.date} -->`;
      // Flatten revision metadata so repeated edits retain history without exponential growth.
      const previous = block.snapshot.replace(/\n  <!-- workasis:revision:[A-Za-z0-9+/=]+ -->/g, "").replace(/\n  <!-- workasis:edit:[^\n]+ -->/g, "");
      replacement += [...entry.revisions, previous].map(snapshot => `\n  <!-- workasis:revision:${Buffer.from(snapshot).toString("base64")} -->`).join("");
      if (receipt) replacement += `\n  <!-- workasis:edit:${receipt}:${hash(replacement)} -->`;
    }
    return raw.slice(0, block.start) + replacement + raw.slice(block.end);
  }, { checked: true });
}
