import { createHash } from "node:crypto";
import { parseFrontmatter } from "@/lib/vault/frontmatter";

export const textHash = (text: string) => createHash("sha256").update(text).digest("hex");
export function sourceIdentity(text: string, rel: string) {
  const sid = parseFrontmatter(text).data.sid;
  return typeof sid === "string" && sid.trim() ? `sid:${sid}` : `path:${rel}`;
}

export function ingestReceipts(log: string) {
  return log.split(/^## /m).flatMap(section => {
    const match = /^\[[^\]]+\] ingest \| (.+)\n[\s\S]*?来源版本：([a-f0-9]{64})/.exec(section);
    if (!match) return [];
    return [{ rel: match[1], version: match[2], id: /来源标识：([^\n]+)/.exec(section)?.[1],
      pages: [...section.matchAll(/^- (Work\/wiki\/.+\.md)$/gm)].map(m => m[1]) }];
  });
}

export function sourceReceipt(log: string, rel: string, text: string) {
  const receipts = ingestReceipts(log).reverse();
  const id = sourceIdentity(text, rel);
  const known = receipts.find(r => r.id === id) ?? receipts.find(r => r.rel === rel && (!r.id || r.id === id));
  if (known) return known;
  // Legacy receipts lack IDs. Recover a moved, byte-identical source only if
  // the historical path is unambiguous. New receipts record the stable SID.
  const matches = receipts.filter(r => !r.id && r.version === textHash(text));
  return new Set(matches.map(r => r.rel)).size === 1 ? matches[0] : undefined;
}

export function metadataList(value: unknown): string[] {
  return (Array.isArray(value) ? value : typeof value === "string" ? [value] : [])
    .filter((v): v is string => typeof v === "string" && !!v.trim())
    .map(v => v.trim());
}
