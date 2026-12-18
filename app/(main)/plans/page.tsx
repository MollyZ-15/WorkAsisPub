import { redirect } from "next/navigation";
import { plansRedirectTarget } from "@/lib/taskbook/plans-redirect";

export const dynamic = "force-dynamic";

/** /plans 已退役:重定向到任务书,合法的 date/tier 透传,非法静默丢弃。 */
export default async function PlansPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(await searchParams)) {
    if (typeof value === "string") params.set(key, value);
  }
  redirect(plansRedirectTarget(params));
}
