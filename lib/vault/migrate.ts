import * as fs from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { fromMarkdown } from "mdast-util-from-markdown";
import type { RootContent, Root } from "mdast";

const START = "<!-- workasis:review:start -->";
const END = "<!-- workasis:review:end -->";
const hash = (data: Buffer) => createHash("sha256").update(data).digest("hex");

/** Offline only: callers must stop the app and other vault writers first. */
export async function migrateVault(
  root: string,
  options: { apply?: boolean } = {},
) {
  root = path.resolve(root);
  for (let p = root; ; p = path.dirname(p)) {
    if ((await fs.lstat(p)).isSymbolicLink())
      throw new Error(`Symlink refused: ${p}`);
    if (p === path.dirname(p)) break;
  }
  const files = new Map<string, Buffer>();
  const dirs = new Set<string>();
  async function scan(rel = "") {
    for (const entry of await fs.readdir(path.join(root, rel), {
      withFileTypes: true,
    })) {
      const name = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isSymbolicLink()) throw new Error(`Symlink refused: ${name}`);
      if (entry.isDirectory()) {
        dirs.add(name);
        await scan(name);
      } else if (entry.isFile())
        files.set(name, await fs.readFile(path.join(root, name)));
      else throw new Error(`Special file refused: ${name}`);
    }
  }
  await scan();
  const moves = new Map<string, string>();
  const output = new Map(files);
  const origins = new Map<string, string>();
  const created = new Set<string>();
  function reserve(destination: string) {
    if (
      files.has(destination) ||
      dirs.has(destination) ||
      [...created].some(
        (name) => name.toLowerCase() === destination.toLowerCase(),
      )
    ) {
      throw new Error(`Destination conflict: ${destination}`);
    }
    for (
      let p = path.posix.dirname(destination);
      p !== ".";
      p = path.posix.dirname(p)
    ) {
      if (files.has(p) || created.has(p))
        throw new Error(`Parent conflict: ${p}`);
    }
    created.add(destination);
  }
  for (const [name, data] of files) {
    const daily = /^Daily\/(\d{4})-(\d{2})-(\d{2})\.md$/.exec(name);
    const attachment = /^Personal\/Attachments\/(\d{4})-(\d{2})\/(.+)$/.exec(
      name,
    );
    const destination = daily
      ? `Daily/${daily[1]}/${daily[2]}/${daily[1]}-${daily[2]}-${daily[3]}.md`
      : attachment
        ? `Personal/Attachments/Habits/${attachment[1]}/${attachment[2]}/${attachment[3]}`
        : null;
    if (destination) {
      reserve(destination);
      moves.set(name, destination);
      output.delete(name);
      output.set(destination, data);
      origins.set(destination, name);
    }
    if (!/^Personal\/Plans\/[^/]+\.md$/.test(name)) continue;
    const text = data.toString("utf8");
    if (!Buffer.from(text).equals(data))
      throw new Error(`Invalid UTF-8 Markdown: ${name}`);
    const start = text.indexOf(START),
      end = text.indexOf(END);
    if (start === -1 && end === -1) continue;
    if (
      start === -1 ||
      end < start ||
      text.indexOf(START, start + START.length) !== -1 ||
      text.indexOf(END, end + END.length) !== -1
    ) {
      throw new Error(`Malformed review markers: ${name}`);
    }
    const inner = text.slice(start + START.length, end);
    if (!inner.trim()) continue;
    const id = path.posix.basename(name, ".md");
    if (!/^\d{4}(?:-(?:0[1-9]|1[0-2])(?:-W[1-6])?)?$/.test(id))
      throw new Error(`Unknown review id: ${id}`);
    const review = `Personal/Reviews/${id.slice(0, 4)}/${id.length === 4 ? "" : `${id.slice(5, 7)}/`}${id}.md`;
    const definitions = new Map<string, boolean>();
    const usages: Array<{ identifier: string; inside: boolean }> = [];
    function checkReferences(node: Root | RootContent) {
      const inside =
        node.position!.start.offset! >= start + START.length &&
        node.position!.end.offset! <= end;
      if (node.type === "definition" && !definitions.has(node.identifier))
        definitions.set(node.identifier, inside);
      if (node.type === "linkReference" || node.type === "imageReference")
        usages.push({ identifier: node.identifier, inside });
      if ("children" in node) node.children.forEach(checkReferences);
    }
    checkReferences(fromMarkdown(text));
    if (
      usages.some(
        (use) =>
          definitions.has(use.identifier) &&
          definitions.get(use.identifier) !== use.inside,
      )
    ) {
      throw new Error(
        `Review reference definition crosses marker boundary: ${name}`,
      );
    }
    reserve(review);
    output.set(review, Buffer.from(inner));
    origins.set(review, name);
    output.set(
      name,
      Buffer.from(text.slice(0, start) + text.slice(end + END.length)),
    );
  }
  // Match complete vault-relative targets, not URL substrings or plan IDs.
  const references = [...moves]
    .flatMap(([from, to]) => {
      const pairs = [
        [from, to],
        [encodeURI(from), encodeURI(to)],
      ];
      if (from.startsWith("Daily/"))
        pairs.push([from.slice(0, -3), to.slice(0, -3)]);
      return pairs;
    })
    .sort((a, b) => b[0].length - a[0].length);
  for (const [name, data] of output) {
    if (!/\.md$/i.test(name)) continue;
    let text = data.toString("utf8");
    if (!Buffer.from(text).equals(data))
      throw new Error(`Invalid UTF-8 Markdown: ${name}`);
    const origin = origins.get(name) ?? name;
    const extracted = origin !== name && !moves.has(origin);
    const edits: Array<{ start: number; end: number; value: string }> = [];
    const protectedRanges: Array<[number, number]> = [];
    function target(url: string, wiki: boolean) {
      if (/^(?:[a-z][a-z\d+.-]*:|\/)/i.test(url)) return url;
      if (/^[#?]/.test(url)) {
        if (extracted)
          throw new Error(
            `Ambiguous review-local reference in ${origin}: ${url}`,
          );
        return url;
      }
      const split = url.search(/[?#]/);
      const rawPath = split === -1 ? url : url.slice(0, split);
      const suffix = split === -1 ? "" : url.slice(split);
      let decoded: string;
      try {
        decoded = decodeURIComponent(rawPath);
      } catch {
        throw new Error(`Unsupported encoded reference in ${origin}: ${url}`);
      }
      if (!decoded) return url;
      // Existing vault-root links keep their convention. Bare wiki names use vault lookup.
      const explicit = /^\.\.?\//.test(decoded);
      const rootTarget =
        decoded.includes("/") &&
        (files.has(decoded) ||
          files.has(`${decoded}.md`) ||
          /^(Daily|Personal|Templates)\//.test(decoded));
      if (!explicit && (rootTarget || (wiki && !decoded.includes("/"))))
        return url;
      const resolved = path.posix.normalize(
        path.posix.join(path.posix.dirname(origin), decoded),
      );
      if (resolved === ".." || resolved.startsWith("../"))
        throw new Error(`Reference escapes vault in ${origin}: ${url}`);
      const extensionless = !files.has(resolved) && files.has(`${resolved}.md`);
      const oldTarget = extensionless ? `${resolved}.md` : resolved;
      let newTarget = moves.get(oldTarget) ?? oldTarget;
      if (extensionless) newTarget = newTarget.slice(0, -3);
      if (origin === name && !moves.has(oldTarget)) return url;
      let relative = path.posix.relative(path.posix.dirname(name), newTarget);
      if (explicit && !relative.startsWith(".")) relative = `./${relative}`;
      if (/%[\da-f]{2}/i.test(rawPath))
        relative = encodeURI(relative)
          .replace(/#/g, "%23")
          .replace(/\?/g, "%3F");
      return relative + suffix;
    }
    function visit(node: Root | RootContent) {
      const begin = node.position!.start.offset!,
        end = node.position!.end.offset!;
      if (["code", "inlineCode", "html"].includes(node.type))
        protectedRanges.push([begin, end]);
      if (
        node.type === "link" ||
        node.type === "image" ||
        node.type === "definition"
      ) {
        const rewritten = target(node.url, false);
        if (rewritten !== node.url) {
          const raw = text.slice(begin, end);
          const opener =
            node.type === "definition"
              ? /^ {0,3}\[[^\n]+?\]:\s*/.exec(raw)
              : /\]\(\s*/.exec(raw);
          const offset = opener ? opener.index + opener[0].length : -1;
          const urlStart = offset + (raw[offset] === "<" ? 1 : 0);
          if (
            offset < 0 ||
            raw.slice(urlStart, urlStart + node.url.length) !== node.url
          ) {
            throw new Error(
              `Unsupported relative Markdown syntax in ${origin}: ${raw}`,
            );
          }
          edits.push({
            start: begin + urlStart,
            end: begin + urlStart + node.url.length,
            value: rewritten,
          });
        }
      }
      if ("children" in node) node.children.forEach(visit);
    }
    visit(fromMarkdown(text));
    for (const match of text.matchAll(/\[\[([^\]\n]+)\]\]/g)) {
      if (
        protectedRanges.some(
          ([start, end]) => match.index >= start && match.index < end,
        )
      )
        continue;
      const url = match[1].split("|")[0];
      const rewritten = target(url, true);
      if (rewritten !== url)
        edits.push({
          start: match.index + 2,
          end: match.index + 2 + url.length,
          value: rewritten,
        });
    }
    for (const edit of edits.sort((a, b) => b.start - a.start))
      text = text.slice(0, edit.start) + edit.value + text.slice(edit.end);
    for (const [from, to] of references) {
      const escaped = from.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      text = text.replace(
        new RegExp(
          `(^|[\\s\\[\\(<'\"])${escaped}(?=$|[\\s\\]\\)>#|?'\"])`,
          "g",
        ),
        (_, prefix) => prefix + to,
      );
    }
    output.set(name, Buffer.from(text));
  }
  const writes = [...output].filter(
    ([name, data]) => !files.get(name)?.equals(data),
  );
  // Ask the filesystem too: macOS may resolve differently cased names to an existing file.
  for (const name of created) {
    for (let p = name; p !== "."; p = path.posix.dirname(p)) {
      const stat = await fs
        .lstat(path.join(root, p))
        .catch((error: NodeJS.ErrnoException) => {
          if (error.code === "ENOENT") return null;
          throw error;
        });
      if (stat && (p === name || !stat.isDirectory() || stat.isSymbolicLink()))
        throw new Error(`Destination conflict: ${p}`);
    }
  }
  const result = {
    vault: root,
    applied: false,
    moves: Object.fromEntries(moves),
    writes: writes.map(([name]) => name),
    backup: null as string | null,
  };
  if (!options.apply || (!writes.length && !moves.size)) return result;

  const backup = await fs.mkdtemp(
    path.join(path.dirname(root), `${path.basename(root)}.backup-`),
  );
  result.backup = backup;
  await fs.mkdir(path.join(backup, "vault"));
  for (const dir of dirs)
    await fs.mkdir(path.join(backup, "vault", dir), { recursive: true });
  for (const [name, data] of files) {
    const target = path.join(backup, "vault", name);
    await fs.writeFile(target, data, { flag: "wx" });
    if (hash(await fs.readFile(target)) !== hash(data))
      throw new Error(`Backup verification failed: ${name}`);
  }
  const manifest = {
    version: 1,
    vault: root,
    createdAt: new Date().toISOString(),
    status: "backed-up",
    files: [...files].map(([name, data]) => ({
      path: name,
      bytes: data.length,
      sha256: hash(data),
    })),
    directories: [...dirs],
    moves: result.moves,
    writes: result.writes,
  };
  const manifestPath = path.join(backup, "manifest.json");
  await fs.writeFile(manifestPath, JSON.stringify(manifest, null, 2), {
    flag: "wx",
  });
  // Verify the snapshot again before the first mutation. This is not a live-writer lock.
  const originalNames = [...files.keys()].sort();
  files.clear();
  dirs.clear();
  await scan();
  if (
    JSON.stringify([...dirs].sort()) !==
      JSON.stringify([...manifest.directories].sort()) ||
    JSON.stringify([...files.keys()].sort()) !==
      JSON.stringify(originalNames) ||
    manifest.files.some((f) => hash(files.get(f.path)!) !== f.sha256)
  ) {
    throw new Error(
      `Vault changed during backup; no migration applied. Backup: ${backup}`,
    );
  }
  try {
    for (const [name, data] of writes) {
      const target = path.join(root, name);
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.writeFile(target, data, {
        flag: created.has(name) ? "wx" : "w",
      });
    }
    for (const name of moves.keys()) await fs.unlink(path.join(root, name));
    manifest.status = "complete";
    await fs.writeFile(manifestPath, JSON.stringify(manifest, null, 2));
  } catch (error) {
    throw new Error(
      `Migration interrupted. Stop all vault writers and restore from ${backup}/vault using docs/vault-migration.md. Do not rerun on the partial vault.`,
      { cause: error },
    );
  }
  result.applied = true;
  return result;
}
