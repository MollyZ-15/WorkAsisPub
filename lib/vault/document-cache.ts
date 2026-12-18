import type { VaultStore } from "./store";

type Entry<T> = { version: string; context: string; value: T };

/** Rebuildable, process-local index for derived Markdown data. Check file metadata on every lookup. */
export class VaultDocumentCache<T> {
  private readonly entries = new Map<string, Entry<T>>();

  constructor(private readonly maxEntries = 2048) {}

  async read(store: VaultStore, rel: string, context: string, load: () => Promise<T>): Promise<T> {
    const key = JSON.stringify([store.rootPath, rel]);
    const version = await store.fileVersion(rel);
    const entry = this.entries.get(key);
    if (version && entry?.version === version && entry.context === context) {
      this.entries.delete(key);
      this.entries.set(key, entry);
      return entry.value;
    }
    this.entries.delete(key);
    const value = await load();
    if (version && version === await store.fileVersion(rel)) {
      if (this.entries.size >= this.maxEntries) {
        const oldest = this.entries.keys().next();
        if (!oldest.done) this.entries.delete(oldest.value);
      }
      this.entries.set(key, { version, context, value });
    }
    return value;
  }
}
