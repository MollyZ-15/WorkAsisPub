import { readFile } from "node:fs/promises";
import path from "node:path";
import type { Domain } from "@/lib/mode";
import { WORK_DIR } from "@/lib/work/scaffold";

/**
 * 喂给 AI 的规则文档按归属分组，两组**互斥**（spec work-mode/domain-isolation
 * 「模式之间不共享 AI 记忆与规则」）：
 *
 * - 生活侧只给根部两份（与引入归属之前逐字相同）；
 * - 工作侧只给 `Work/` 下的两份（`lib/work/scaffold.ts` 播种）。
 *
 * 生活模式 MUST NOT 读到 `Work/` 下任何内容，工作模式 MUST NOT 读到生活侧的
 * 任何内容。所以这里不能写「公共规则 + 各自补充」——那样两边都会看到对方的东西。
 * 归属筛选只在这一处生效：dsh 每个模型步都会重新拉一次，改了立刻生效。
 */
export const DOMAIN_RULE_FILES: Record<Domain, readonly string[]> = {
  life: ["AGENTS.md", ".workasis/data-guide.md"],
  work: [`${WORK_DIR}/AGENTS.md`, `${WORK_DIR}/schema.md`],
};

/** 生活侧文件不得落在工作区目录下；两组之间不得有交集。 */
function assertDisjoint(): void {
  const life = DOMAIN_RULE_FILES.life;
  const work = DOMAIN_RULE_FILES.work;
  for (const rel of life) {
    if (rel === WORK_DIR || rel.startsWith(`${WORK_DIR}/`)) {
      throw new Error(`生活侧规则文件落在工作区目录下：${rel}`);
    }
  }
  for (const rel of work) {
    if (!rel.startsWith(`${WORK_DIR}/`)) {
      throw new Error(`工作侧规则文件不在工作区目录下：${rel}`);
    }
    if (life.includes(rel)) throw new Error(`规则文件被两个归属共用：${rel}`);
  }
}

/**
 * 某个归属的 AI 规则全文。任一文件读不到就抛错——dsh 侧把「拿不到规则」
 * 当作模型调用失败（fail-closed），不能悄悄降级成没有规则。
 */
export async function domainRules(root: string, domain: Domain): Promise<string> {
  assertDisjoint();
  const files = DOMAIN_RULE_FILES[domain];
  const parts = await Promise.all(files.map((rel) => readFile(path.join(root, rel), "utf8")));
  return parts.join("\n\n");
}
