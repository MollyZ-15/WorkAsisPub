import { createHash, randomUUID } from "node:crypto";
import { VaultStore } from "@/lib/vault/store";
import { parseFrontmatter } from "@/lib/vault/frontmatter";
import { dailyRel } from "@/lib/vault/daily";
import { isValidDate } from "@/lib/date";
import { regionsById } from "./catalog";
import {
  addVisitMd,
  newRegionMd,
  parseRegionMd,
  removeVisitMd,
  repairVisitIds,
  type MdVisit,
  type ParsedVisit,
} from "./md";
import type { Candidate, Region, Source, TravelMutation, TravelState, Visit } from "./types";
export { travelSummary } from "./types";

/**
 * 存储布局(spec:docs/superpowers/specs/2026-09-25-travel-md-storage-design.md):
 * - 到访记录 → Personal/Travel/<国家名>/<地区名>.md,frontmatter regionId 为权威锚点;
 * - 机器账本(候选人/幂等回执/visitMeta)→ Personal/Travel/.state.json;
 * - 首次读取自动迁移旧 footprints.json,原文件改名 .bak 留底。
 * 跨文件写入先写内容、后记账本;visit id 幂等,重试安全。
 */

const DIR = "Personal/Travel";
const STATE_REL = `${DIR}/.state.json`;
const LEGACY_REL = `${DIR}/footprints.json`;
const LEGACY_BAK = `${LEGACY_REL}.bak`;

interface VisitMeta {
  recordedAt: string;
  source?: Source;
}
interface MachineState {
  candidates: Candidate[];
  receipts: Record<string, string>;
  visitMeta: Record<string, VisitMeta>;
}

function emptyMachine(): MachineState {
  return { candidates: [], receipts: {}, visitMeta: {} };
}

function parseMachine(raw: string): MachineState {
  if (!raw) return emptyMachine();
  const state = JSON.parse(raw);
  if (
    !Array.isArray(state.candidates) ||
    !state.receipts ||
    typeof state.receipts !== "object" ||
    !state.visitMeta ||
    typeof state.visitMeta !== "object"
  )
    throw new Error("Travel data is damaged; restore the vault file before editing");
  return state;
}

/** 旧 footprints.json 格式(迁移用)。 */
function parseLegacy(raw: string): TravelState {
  const state = JSON.parse(raw);
  if (
    !Array.isArray(state.visits) ||
    !Array.isArray(state.candidates) ||
    !state.receipts ||
    typeof state.receipts !== "object"
  )
    throw new Error("Travel data is damaged; restore the vault file before editing");
  return state;
}

interface RegionFile {
  rel: string;
  regionId: string;
  country: string;
  visits: ParsedVisit[];
}

/** 读出全部地区 md;repair 时给手写无 id 段补 id 并写回(read-repair)。 */
async function readRegionFiles(
  store: VaultStore,
  { repair = false }: { repair?: boolean } = {},
): Promise<RegionFile[]> {
  const files = (await store.listFiles(DIR)).filter((f) => {
    const name = f.split("/").pop() ?? "";
    return f.endsWith(".md") && !name.startsWith(".");
  });
  const out: RegionFile[] = [];
  for (const rel of files) {
    const raw = await store.readTextIfExists(rel);
    if (raw === null) continue;
    let parsed = parseRegionMd(raw);
    if (!parsed || !regionsById.has(parsed.regionId)) continue;
    if (repair && parsed.visits.some((v) => !v.id)) {
      const result = repairVisitIds(raw, () => randomUUID());
      if (result.changed) {
        try {
          // expectedText 保证写回的就是刚读到的内容,修补的 id 与本快照一致;
          // 并发改动则放弃本次修补,下次读取重试。
          await store.updateText(rel, () => result.text, { expectedText: raw });
          parsed = parseRegionMd(result.text) ?? parsed;
        } catch {
          // 文件被并发修改:本次先按原内容返回
        }
      }
    }
    out.push({ rel, ...parsed });
  }
  return out;
}

/** 地区文件路径:优先复用同 regionId 的既有文件,否则规范路径,撞名加 id 后缀。 */
async function regionFileRel(
  store: VaultStore,
  region: Region,
  known?: RegionFile[],
): Promise<string> {
  const files = known ?? (await readRegionFiles(store));
  const existing = files.find((f) => f.regionId === region.id);
  if (existing) return existing.rel;
  const base = `${DIR}/${region.countryName}/${region.name}`;
  if ((await store.readTextIfExists(`${base}.md`)) === null) return `${base}.md`;
  return `${base}-${region.id}.md`;
}

async function appendVisit(store: VaultStore, region: Region, visit: MdVisit) {
  const rel = await regionFileRel(store, region);
  await store.updateText(rel, (cur, exists) =>
    addVisitMd(exists ? cur : newRegionMd(region), visit),
  );
}

/** add 的 visit id 由 operationId 派生:跨文件崩溃后用同一 operationId 重试不产生重复段。 */
function idFromOperation(operationId: string): string {
  const h = createHash("sha256").update(`travel:add:${operationId}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
}

/** 旧 JSON → md + .state.json,幂等;完成后旧文件改名 .bak。 */
async function ensureMigrated(store: VaultStore) {
  const legacy = await store.readTextIfExists(LEGACY_REL);
  if (legacy === null) return;
  const state = parseLegacy(legacy);
  const byRegion = new Map<string, Visit[]>();
  for (const v of state.visits) {
    const list = byRegion.get(v.regionId) ?? [];
    list.push(v);
    byRegion.set(v.regionId, list);
  }
  for (const [regionId, visits] of byRegion) {
    const region = regionsById.get(regionId);
    if (!region) continue;
    const rel = await regionFileRel(store, region);
    await store.updateText(rel, (cur, exists) => {
      let text = exists ? cur : newRegionMd(region);
      for (const v of visits)
        text = addVisitMd(text, { id: v.id, date: v.date, note: v.note });
      return text;
    });
  }
  await store.updateText(STATE_REL, (raw) => {
    const machine = parseMachine(raw);
    const ids = new Set(machine.candidates.map((c) => c.id));
    for (const c of state.candidates) if (!ids.has(c.id)) machine.candidates.push(c);
    Object.assign(machine.receipts, state.receipts);
    for (const v of state.visits)
      machine.visitMeta[v.id] ??= {
        recordedAt: v.recordedAt,
        ...(v.source ? { source: v.source } : {}),
      };
    return JSON.stringify(machine, null, 2);
  });
  await store.createIfMissing(LEGACY_BAK, legacy);
  await store.deleteFile(LEGACY_REL);
}

async function readMachine(store: VaultStore): Promise<MachineState> {
  return parseMachine(await store.readFile(STATE_REL));
}

export async function readTravel(store: VaultStore): Promise<TravelState> {
  await ensureMigrated(store);
  const machine = await readMachine(store);
  const files = await readRegionFiles(store, { repair: true });
  const visits: Visit[] = [];
  for (const f of files)
    for (const v of f.visits) {
      if (!v.id) continue;
      const meta = machine.visitMeta[v.id];
      visits.push({
        id: v.id,
        regionId: f.regionId,
        country: f.country,
        date: v.date,
        note: v.note,
        recordedAt: meta?.recordedAt ?? "",
        ...(meta?.source ? { source: meta.source } : {}),
      });
    }
  return { visits, candidates: machine.candidates, receipts: machine.receipts };
}

export async function eventSource(
  store: VaultStore,
  date: string,
  id: string,
): Promise<Source | null> {
  const { data } = parseFrontmatter(await store.readFile(dailyRel(date)));
  const event = Array.isArray(data.events)
    ? data.events.find((e) => e && typeof e === "object" && e.id === id)
    : undefined;
  if (!event) return null;
  const text = JSON.stringify(event);
  return {
    date,
    id,
    text,
    version: createHash("sha256").update(text).digest("hex"),
  };
}

export async function sourceCurrent(store: VaultStore, source: Source) {
  return (
    (await eventSource(store, source.date, source.id))?.version ===
    source.version
  );
}

export async function visibleTravel(store: VaultStore) {
  const state = await readTravel(store);
  const candidates = [];
  for (const c of state.candidates)
    if (c.status === "pending" && (await sourceCurrent(store, c.source)))
      candidates.push(c);
  return { visits: state.visits, candidates };
}

export async function publishCandidates(
  store: VaultStore,
  source: Source,
  values: Array<{ regionId: string; date: string; evidence: string }>,
) {
  await ensureMigrated(store);
  if (!(await sourceCurrent(store, source))) return;
  await store.updateTextAsync(STATE_REL, async (raw) => {
    if (!(await sourceCurrent(store, source))) return raw;
    const state = parseMachine(raw);
    for (const value of values) {
      if (!regionsById.has(value.regionId)) continue;
      const id = createHash("sha256")
        .update(`${source.id}:${value.regionId}`)
        .digest("hex");
      const old = state.candidates.find((c) => c.id === id);
      if (old && old.status !== "pending") continue;
      const next: Candidate = { ...value, source, id, status: "pending" };
      if (old) Object.assign(old, next);
      else state.candidates.push(next);
    }
    return JSON.stringify(state, null, 2);
  });
}

/** 记账本(候选人状态/visitMeta/回执);回执重放直接返回,指纹不符抛错。 */
async function updateMachine(
  store: VaultStore,
  input: TravelMutation,
  fingerprint: string,
  mutate: (state: MachineState) => void | Promise<void>,
) {
  await store.updateTextAsync(STATE_REL, async (raw) => {
    const state = parseMachine(raw);
    if (Object.hasOwn(state.receipts, input.operationId)) {
      if (state.receipts[input.operationId] !== fingerprint)
        throw new Error("Operation reused with different input");
      return raw;
    }
    await mutate(state);
    state.receipts[input.operationId] = fingerprint;
    return JSON.stringify(state, null, 2);
  });
}

export async function mutateTravel(store: VaultStore, input: TravelMutation) {
  if (!input || !["add", "delete", "confirm", "ignore"].includes(input.action))
    throw new Error("Invalid action");
  if (
    typeof input.operationId !== "string" ||
    !/^[a-zA-Z0-9-]{1,100}$/.test(input.operationId)
  )
    throw new Error("Invalid operationId");
  if (
    input.action !== "add" &&
    (typeof input.id !== "string" || !input.id || input.id.length > 100)
  )
    throw new Error("Invalid id");
  if (input.regionId !== undefined && typeof input.regionId !== "string")
    throw new Error("Invalid regionId");
  if (
    input.date !== undefined &&
    (typeof input.date !== "string" ||
      (input.date !== "" &&
        (!isValidDate(input.date) ||
          input.date > new Date().toISOString().slice(0, 10))))
  )
    throw new Error("Invalid visit date");
  if (
    input.note !== undefined &&
    (typeof input.note !== "string" || input.note.length > 10000)
  )
    throw new Error("Invalid note");
  await ensureMigrated(store);
  const fingerprint = JSON.stringify(input);
  const before = await readMachine(store);
  if (Object.hasOwn(before.receipts, input.operationId)) {
    if (before.receipts[input.operationId] !== fingerprint)
      throw new Error("Operation reused with different input");
    return visibleTravel(store);
  }
  const recordedAt = new Date().toISOString();
  // 先写内容(md,按 visit id 幂等),后记账本(.state.json);崩溃重试由同一 operationId 接续。
  if (input.action === "add") {
    const region = regionsById.get(input.regionId ?? "");
    if (!region) throw new Error("Unknown region");
    const id = idFromOperation(input.operationId);
    await appendVisit(store, region, {
      id,
      date: input.date ?? "",
      note: input.note ?? "",
    });
    await updateMachine(store, input, fingerprint, (state) => {
      state.visitMeta[id] = { recordedAt };
    });
  } else if (input.action === "delete") {
    const files = await readRegionFiles(store, { repair: true });
    const hit = files
      .flatMap((f) => f.visits.map((v) => ({ rel: f.rel, visit: v })))
      .find(({ visit }) => visit.id === input.id);
    if (hit)
      await store.updateText(
        hit.rel,
        (cur) => removeVisitMd(cur, input.id!) ?? cur,
      );
    await updateMachine(store, input, fingerprint, (state) => {
      delete state.visitMeta[input.id!];
    });
  } else {
    const candidate = before.candidates.find((c) => c.id === input.id);
    if (
      input.action === "confirm" &&
      candidate?.status === "pending" &&
      !(await sourceCurrent(store, candidate.source))
    )
      throw new Error("Source changed or deleted; refresh candidates");
    if (input.action === "confirm" && candidate?.status === "pending") {
      const region = regionsById.get(input.regionId ?? candidate.regionId);
      if (!region) throw new Error("Unknown region");
      await appendVisit(store, region, {
        id: candidate.id,
        date: input.date ?? candidate.date,
        note: input.note ?? candidate.evidence,
      });
    }
    await updateMachine(store, input, fingerprint, async (state) => {
      const c = state.candidates.find((v) => v.id === input.id);
      if (!c) throw new Error("Candidate not found");
      if (c.status === "pending") {
        if (input.action === "confirm") {
          if (!(await sourceCurrent(store, c.source)))
            throw new Error("Source changed or deleted; refresh candidates");
          if (c.source.version !== candidate?.source.version)
            throw new Error("Source changed; refresh candidates");
          state.visitMeta[c.id] = { recordedAt, source: c.source };
        }
        c.status = input.action === "confirm" ? "confirmed" : "ignored";
      } else if (
        c.status !== (input.action === "confirm" ? "confirmed" : "ignored")
      )
        throw new Error("Candidate already handled");
    });
  }
  return visibleTravel(store);
}
