export type EntityPrefix = "h" | "q" | "g" | "e" | "t" | "prj";

export function isEntityId(value: unknown, prefix?: EntityPrefix): value is string {
  return typeof value === "string" && /^(?:h|q|g|e|t|prj)_[A-Za-z0-9_-]{8}$/.test(value) &&
    (prefix === undefined || value.startsWith(`${prefix}_`));
}

/** Uniform 64-character nanoid alphabet; retry against the owning collection. */
export function createEntityId(prefix: EntityPrefix, existing: ReadonlySet<string> = new Set()): string {
  const alphabet = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ_abcdefghijklmnopqrstuvwxyz-";
  for (let attempt = 0; attempt < 100; attempt++) {
    const bytes = crypto.getRandomValues(new Uint8Array(8));
    const id = `${prefix}_${Array.from(bytes, byte => alphabet[byte & 63]).join("")}`;
    if (!existing.has(id)) return id;
  }
  throw new Error("Entity identity collision limit exceeded");
}
