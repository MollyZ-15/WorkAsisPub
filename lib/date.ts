import dayjs from "dayjs";
import customParseFormat from "dayjs/plugin/customParseFormat";

dayjs.extend(customParseFormat);

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** 严格校验 YYYY-MM-DD 且为真实存在的日期（拒绝 2026-13-99 / 2026-02-30 之类）。 */
export function isValidDate(s: string): boolean {
  return DATE_RE.test(s) && dayjs(s, "YYYY-MM-DD", true).isValid();
}
