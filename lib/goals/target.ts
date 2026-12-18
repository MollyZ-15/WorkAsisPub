import { parseMetricSource } from "./metric-source";

/** Client-safe target validation. Quantity values use integer thousandths. */
export function targetUnits(value: number, source: string): number {
  if (!Number.isFinite(value) || value < 0) throw new Error("Target must be nonnegative");
  const parsed = parseMetricSource(source);
  const scale = parsed.kind === "quantity" ? 3 : 0;
  const [mantissa, exponent = "0"] = String(value).toLowerCase().split("e");
  const [whole, fraction = ""] = mantissa.split(".");
  const shift = scale + Number(exponent) - fraction.length;
  let units = BigInt(whole + fraction);
  if (shift >= 0) units *= BigInt(10) ** BigInt(shift);
  else {
    const divisor = BigInt(10) ** BigInt(-shift);
    if (units % divisor !== BigInt(0)) throw new Error("Invalid target precision");
    units /= divisor;
  }
  if (units > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error("Unsafe target units");
  return Number(units);
}
