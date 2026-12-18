import { createHash } from "node:crypto";
import type { VaultStore } from "@/lib/vault/store";
import { DEFAULT_PROMPTS, type PromptName } from "./prompts-defaults";

const PROMPT_DIR = "workasis/prompts";
// Previous shipped encouragement template through the noteExcerpt placeholder, in LF form.
const LEGACY_ENCOURAGEMENT_SHA256 = "ca893d87070987f2c7854dd8cc6ab3e852284b2deb753017011cb307bf62be30";

function upgradeEncouragementTemplate(template: string): string {
  const end = /\r?\n\{\{noteExcerpt\}\}(?=\r?\n|$)/.exec(template);
  if (!end) return template;
  const boundary = end.index + end[0].length;
  const legacyBody = template.slice(0, boundary).replace(/\r\n/g, "\n");
  const hash = createHash("sha256").update(legacyBody).digest("hex");
  if (hash !== LEGACY_ENCOURAGEMENT_SHA256) return template;
  const additions = template.slice(boundary);
  return additions.trim() ? DEFAULT_PROMPTS.encouragement.trimEnd() + additions : DEFAULT_PROMPTS.encouragement;
}

/** vault 相对路径:<vault>/workasis/prompts/<name>.md */
export function promptRel(name: PromptName): string {
  return `${PROMPT_DIR}/${name}.md`;
}

/**
 * 读 vault 里的 prompt 模板;缺失时用内置默认并 seed 落盘(便于用户
 * 在 Obsidian 里发现后手动编辑)。每次调用现读文件,改 md/切 vault
 * 下次请求即生效,无缓存。已知旧版鼓励正文在读取时升级，保留末尾补充规则。
 * vault 读写异常(切换中/只读/路径无效)时回退内置默认,不阻塞 AI 调用。
 */
export async function loadPromptTemplate(
  store: VaultStore,
  name: PromptName
): Promise<string> {
  const rel = promptRel(name);
  const fallback = DEFAULT_PROMPTS[name];
  try {
    const existing = await store.readTextIfExists(rel);
    if (existing !== null) {
      return name === "encouragement" ? upgradeEncouragementTemplate(existing) : existing;
    }
    await store.createIfMissing(rel, fallback);
    return await store.readFile(rel);
  } catch {
    // fall through to built-in default
  }
  return fallback;
}

/** {{key}} 占位替换;vars 未提供的占位原样保留(便于发现漏传)。 */
export function renderPrompt(
  template: string,
  vars: Record<string, string>
): string {
  return template.replace(/\{\{(\w+)\}\}/g, (match, key: string) =>
    Object.hasOwn(vars, key) ? vars[key] : match
  );
}
