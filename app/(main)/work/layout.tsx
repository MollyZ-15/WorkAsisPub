import { vaultPath } from "@/lib/env";
import { ensureWorkScaffold } from "@/lib/work/scaffold";

/**
 * 工作区外壳。骨架在这里惰性建出——第一次进入 Work 模式（含直接深链到
 * /work/*）时就把目录树与规则文档补齐，不必等用户先做一次「切换」动作。
 *
 * 只增不删且幂等，所以每次请求重复执行是安全的；失败只记录，不让工作区打不开。
 */
export const dynamic = "force-dynamic";

export default async function WorkLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const status = await ensureWorkScaffold(vaultPath());
  if (!status.ready) console.error(`[work-scaffold] ${status.error}`);
  return children;
}
