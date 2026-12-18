import dayjs from "dayjs";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIERS = new Set(["day", "week", "month"]);

/** /plans 退役重定向:合法的 date/tier 透传到 /taskbook,非法静默丢弃。 */
export function plansRedirectTarget(search: URLSearchParams): string {
  const params = new URLSearchParams();
  const date = search.get("date");
  if (date && DATE_RE.test(date) && dayjs(date).format("YYYY-MM-DD") === date)
    params.set("date", date);
  const tier = search.get("tier");
  if (tier !== null && TIERS.has(tier)) params.set("tier", tier);
  const query = params.toString();
  return query ? `/taskbook?${query}` : "/taskbook";
}
