import { serializeFrontmatter } from "@/lib/vault/frontmatter";
import { randomUUID } from "node:crypto";
import type { VaultStore } from "@/lib/vault/store";
import type { Ledger, WritingMode } from "./schema";
import { selectedAnchors, validateLedger } from "./validate";
import { assertScopedPath } from "./scope";

const LEDGERS = "Work/成果证据";
const FILE = /^\d{4}-\d{2}-\d{2}_[0-9a-f-]{36}\.json$/;
export async function listLedgers(store: VaultStore) {
  await assertScopedPath(store, LEDGERS);
  return (await store.listDir(LEDGERS)).filter(name => FILE.test(name)).sort().reverse();
}
export async function loadLedger(store: VaultStore, name: string) {
  if (!FILE.test(name)) throw new Error("非法成果证据文件");
  if (!(await listLedgers(store)).includes(name)) throw new Error("成果证据不存在");
  await assertScopedPath(store, `${LEDGERS}/${name}`);
  const raw = await store.readTextIfExists(`${LEDGERS}/${name}`);
  if (!raw) throw new Error("成果证据不存在");
  return validateLedger(JSON.parse(raw));
}
export async function saveLedger(store: VaultStore, input: Ledger) {
  const ledger = validateLedger(input);
  selectedAnchors(ledger, ledger.anchors.map(a => a.id));
  await assertScopedPath(store, LEDGERS);
  // Append-only versions; existing source and prior confirmed ledgers are never overwritten.
  return store.writeTextUnique(`${LEDGERS}/${ledger.period.to}_${randomUUID()}.json`, JSON.stringify(ledger, null, 2) + "\n");
}
export async function saveDraft(store: VaultStore, input: Ledger, mode: WritingMode, content: string) {
  const ledger = validateLedger(input);
  selectedAnchors(ledger, ledger.anchors.map(a => a.id));
  const dir = mode === "performance" ? "绩效" : "各种获奖";
  await assertScopedPath(store, `Work/${dir}`);
  const label = mode === "performance" ? "绩效自评" : "报奖词";
  const appendix = ledger.anchors.map(a =>
    `### ${a.project}\n角色：${a.role}；阶段：${a.stage}\n` +
    a.evidence.map(e => {
      const s = ledger.sources.find(s => s.id === e.sourceId)!;
      return `- ${s.date} · ${s.ref}\n\n${e.quote.split("\n").map(line => "> " + line).join("\n")}`;
    }).join("\n\n")).join("\n\n");
  return store.writeTextUnique(`Work/${dir}/${ledger.period.to}-${label}-${randomUUID()}.md`,
    serializeFrontmatter({workasisWriting:true,generated:true,draft:true},`# ${label}（草稿，待本人定稿）\n\n期间：${ledger.period.from} 至 ${ledger.period.to}\n\n${content}\n\n---\n\n## 证据附录（不属于提交正文）\n\n${appendix}\n`));
}
