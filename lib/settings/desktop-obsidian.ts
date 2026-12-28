/** Desktop-only, read-only adapter to Obsidian's local vault registry.
 * Never registers, edits, or restarts Obsidian on behalf of the user.
 * URI names are not unique, so only an exact registered folder permits launch.
 * Obsidian's supported actions: https://obsidian.md/help/uri
 */
import { readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { obsidianOpenUri } from "./obsidian-uri";

export type DesktopObsidianResult =
  | { status: "registered"; vaultId: string; uri: string }
  | { status: "registration_required"; reason: "registry_missing" | "registry_unreadable" | "not_registered" | "ambiguous" };

function omitRegistration(reason: Extract<DesktopObsidianResult, { status: "registration_required" }>["reason"]): DesktopObsidianResult {
  return { status: "registration_required", reason };
}

export function obsidianRegistryPath(platform = process.platform, env: Record<string, string | undefined> = process.env): string | null {
  if (platform === "win32") {
    if (!env.APPDATA?.trim()) return null;
    return path.win32.join(env.APPDATA, "obsidian", "obsidian.json");
  }
  const home = env.HOME || os.homedir();
  if (platform === "darwin") return path.posix.join(home, "Library", "Application Support", "obsidian", "obsidian.json");
  if (platform === "linux") return path.posix.join(env.XDG_CONFIG_HOME || path.posix.join(home, ".config"), "obsidian", "obsidian.json");
  return null;
}

function normalizedAbsolute(raw: string, platform: NodeJS.Platform): string | null {
  const pathApi = platform === "win32" ? path.win32 : path.posix;
  let value = raw;
  if (platform === "win32") {
    // Windows extended path prefixes can refer to an ordinary drive/UNC path.
    if (/^\\\\\?\\UNC\\/i.test(value)) value = "\\\\" + value.slice(8);
    else if (/^\\\\\?\\[a-z]:\\/i.test(value)) value = value.slice(4);
    // Refuse drive-relative names or paths with no drive/server identity.
    if (!/^(?:[a-z]:[\\/]|[\\/]{2}[^\\/]+[\\/][^\\/]+)/i.test(value)) return null;
  }
  if (!pathApi.isAbsolute(value)) return null;
  const normalized = pathApi.normalize(value);
  const rootLength = pathApi.parse(normalized).root.length;
  const withoutTrailing = normalized.slice(0, rootLength) + normalized.slice(rootLength).replace(platform === "win32" ? /[\\/]+$/ : /\/+$/, "");
  return platform === "win32" ? withoutTrailing.toLowerCase() : withoutTrailing;
}

export function resolveRegisteredObsidianVault(vault: string, registry: unknown, platform = process.platform): DesktopObsidianResult {
  if (!registry || typeof registry !== "object" || Array.isArray(registry)) return omitRegistration("registry_unreadable");
  const entries = (registry as { vaults?: unknown }).vaults;
  if (entries === undefined) return omitRegistration("not_registered");
  if (!entries || typeof entries !== "object" || Array.isArray(entries)) return omitRegistration("registry_unreadable");
  const target = normalizedAbsolute(vault, platform);
  if (!target) return omitRegistration("not_registered");
  const matches = Object.entries(entries).filter(([id, entry]) => {
    // Obsidian documents a unique 16-character vault ID. Do not forward
    // malformed IDs or accidentally open another equally named vault.
    if (!/^[a-zA-Z0-9_-]{16}$/.test(id) || !entry || typeof entry !== "object") return false;
    const directory = (entry as { path?: unknown }).path;
    return typeof directory === "string" && normalizedAbsolute(directory, platform) === target;
  });
  if (matches.length !== 1) return omitRegistration(matches.length ? "ambiguous" : "not_registered");
  const vaultId = matches[0][0];
  return { status: "registered", vaultId, uri: obsidianOpenUri(vaultId)! };
}

export async function readDesktopObsidianVault(vault: string): Promise<DesktopObsidianResult> {
  const config = obsidianRegistryPath();
  if (!config) return omitRegistration("registry_missing");
  try {
    const text = await readFile(config, "utf8");
    return resolveRegisteredObsidianVault(vault, JSON.parse(text.replace(/^\uFEFF/, "")));
  } catch (error) {
    return omitRegistration((error as NodeJS.ErrnoException).code === "ENOENT" ? "registry_missing" : "registry_unreadable");
  }
}
