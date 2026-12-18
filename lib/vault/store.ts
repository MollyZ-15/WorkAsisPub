import { lstat, mkdir, readdir, readFile, rename, stat, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { parseFrontmatter, serializeFrontmatter } from "./frontmatter";
import { tryAppDbPath } from "@/lib/env";
import { acquireVaultWrite, peekVaultGeneration, releaseAiExecution } from "@/lib/agent/vault-context";

export class VaultConflictError extends Error {
  constructor() { super("File changed before checked write"); this.name = "VaultConflictError"; }
}

export interface CheckedWriteOptions {
  /** Runs after save (also on unchanged replay), before the writer queue advances. */
  afterSave?: (text: string) => void | Promise<void>;
  checked?: boolean;
  expectedText?: string | null;
  backup?: boolean;
}

export class BlockMissingError extends Error {
  readonly rel: string;
  readonly blockName: string;

  constructor(rel: string, blockName: string) {
    super(
      `文件 ${rel} 中缺少区块标记 workasis:${blockName}:start/end，已放弃写入`
    );
    this.name = "BlockMissingError";
    this.rel = rel;
    this.blockName = blockName;
  }
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * VaultStore — vault（markdown）唯一写入口。
 *
 * - 所有写操作经内部串行队列执行（单写者），并发调用安全；
 * - 写入流程：重读文件 → 应用变换 → 写临时文件 → rename 原子落盘；
 * - updateBlock 只改 `<!-- workasis:NAME:start/end -->` 之间的内容，
 *   区块外的手写内容（Obsidian 编辑）永不丢失；
 * - rel 禁止含 `..` 或绝对路径。
 */
export class VaultStore {
  private readonly root: string;
  private readonly contextDb: string | null;
  private readonly generation: string;
  private static readonly queues = new Map<string, Promise<unknown>>();
  private static readonly paused = new Set<string>();

  static pauseWrites(rootPath: string) {
    const root = path.resolve(rootPath);
    if (this.paused.has(root)) throw new Error("数据目录正在切换");
    this.paused.add(root);
    return {
      drained: this.queues.get(root) ?? Promise.resolve(),
      resume: () => { this.paused.delete(root); },
    };
  }

  constructor(rootPath: string) {
    this.root = path.resolve(rootPath);
    this.contextDb = tryAppDbPath();
    this.generation = this.contextDb ? peekVaultGeneration(this.contextDb) : "";
  }

  get rootPath(): string { return this.root; }

  async withWriteLease<T>(job: () => Promise<T>, switchToken?: string): Promise<T> {
    const lease = this.contextDb ? acquireVaultWrite(this.contextDb, this.root, this.generation, switchToken) : undefined;
    try { return await job(); }
    finally { if (lease && this.contextDb) releaseAiExecution(this.contextDb, lease); }
  }

  /** 读取文件内容；不存在时返回空字符串。 */
  async readFile(rel: string): Promise<string> {
    return (await this.readTextIfExists(rel)) ?? "";
  }

  async readTextIfExists(rel: string): Promise<string | null> {
    const abs = this.resolve(rel);
    try {
      return await readFile(abs, "utf8");
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw err;
    }
  }

  /** 读取二进制文件；不存在时返回 null。 */
  async readBinary(rel: string): Promise<Buffer | null> {
    const abs = this.resolve(rel);
    try {
      return await readFile(abs);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw err;
    }
  }

  /**
   * 原子写入二进制文件；目标已存在时自动追加 -2/-3 序号去重。
   * 存在性检查与写入在同一个串行任务内完成，并发上传不会互相覆盖。
   * 返回实际写入的 rel 路径。
   */
  // Linked text transforms run in this queue turn and must not enqueue writes.
  writeBinaryUnique(rel: string, data: Uint8Array, linkedText?: {
    rel: string;
    transform: (current: string, exists: boolean, binaryRel: string) => Promise<string>;
  }): Promise<string> {
    return this.enqueue(async () => {
      const finalRel = await this.uniqueRel(rel);
      const abs = this.resolve(finalRel);
      const tmp = `${abs}.tmp-${randomUUID()}`;
      let saved = false;
      let linkedTextSaved = false;
      const save = async () => {
        await mkdir(path.dirname(abs), { recursive: true });
        await writeFile(tmp, data, { flag: "wx" });
        await rename(tmp, abs);
        saved = true;
      };
      try {
        if (linkedText) {
          await this.writeTextNow(linkedText.rel, async (current, exists) => {
            const next = await linkedText.transform(current, exists, finalRel);
            await save();
            return next;
          }, false, { checked: true, backup: true, afterSave: () => { linkedTextSaved = true; } });
        } else await save();
      } catch (error) {
        // A post-commit cleanup failure must not break the saved media reference.
        if (saved && !linkedTextSaved) await unlink(abs);
        throw error;
      } finally {
        await unlink(tmp).catch(err => { if (err.code !== "ENOENT") throw err; });
      }
      return finalRel;
    });
  }

  /** 列出 vault 内某目录的一层条目名；目录不存在返回空数组。 */
  async listDir(rel: string): Promise<string[]> {
    const abs = this.resolve(rel);
    try {
      return await readdir(abs);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw err;
    }
  }

  async fileVersion(rel: string): Promise<string | null> {
    try {
      const info = await lstat(this.resolve(rel), { bigint: true });
      if (!info.isFile()) return null;
      return [info.dev, info.ino, info.size, info.mtimeNs, info.ctimeNs].join(":");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
  }

  /** Recursively list vault-relative files without following symbolic links. */
  async listFiles(rel: string): Promise<string[]> {
    const abs = this.resolve(rel);
    try {
      if ((await lstat(abs)).isSymbolicLink()) return [];
      const entries = await readdir(abs, { withFileTypes: true });
      const files: string[] = [];
      for (const entry of entries) {
        const child = `${rel}/${entry.name}`;
        if (entry.isDirectory()) files.push(...await this.listFiles(child));
        else if (entry.isFile()) files.push(child);
      }
      return files.sort();
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw err;
    }
  }

  /** Recursively list vault-relative directories (含空目录),不跟随符号链接。 */
  async listDirs(rel: string): Promise<string[]> {
    const abs = this.resolve(rel);
    try {
      if ((await lstat(abs)).isSymbolicLink()) return [];
      const entries = await readdir(abs, { withFileTypes: true });
      const dirs: string[] = [];
      for (const entry of entries) {
        if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
        const child = `${rel}/${entry.name}`;
        dirs.push(child, ...await this.listDirs(child));
      }
      return dirs.sort();
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
      return [];
    }
  }

  /** 新建目录(含父级);目标已存在且是目录时静默成功,是文件时报错。 */
  createDir(rel: string): Promise<void> {
    return this.enqueue(async () => {
      const abs = this.resolve(rel);
      let parent = path.dirname(abs);
      while (parent !== this.root) {
        try {
          if ((await lstat(parent)).isSymbolicLink()) {
            throw new Error("不支持符号链接路径");
          }
        } catch (err) {
          // 父目录尚未存在时由 mkdir recursive 一并创建。
          if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
        }
        parent = path.dirname(parent);
      }
      try {
        await mkdir(abs, { recursive: true });
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === "EEXIST")
          throw new Error("同名文件已存在");
        throw err;
      }
    });
  }

  /** writeBinaryUnique 的文本版：原子写入文本，重名自动追加 -2/-3 序号。 */
  // Content factories run inside the queue and must not enqueue writes themselves.
  writeTextUnique(
    rel: string,
    content: string | (() => Promise<string>),
  ): Promise<string> {
    return this.enqueue(async () => {
      const text = typeof content === "function" ? await content() : content;
      const finalRel = await this.uniqueRel(rel);
      const abs = this.resolve(finalRel);
      await mkdir(path.dirname(abs), { recursive: true });
      const tmp = `${abs}.tmp-${process.pid}`;
      await writeFile(tmp, text, "utf8");
      await rename(tmp, abs);
      return finalRel;
    });
  }

  /**
   * 通用文本读-改-写：重读文件（不存在为 ""）→ transform → 原子落盘。
   * 供非 markdown 数据（如 habits.json）复用单写者队列。
   */
  updateText(
    rel: string,
    transform: (current: string, exists: boolean) => string,
    options: CheckedWriteOptions = {},
  ): Promise<void> {
    return this.enqueueWrite(rel, transform, false, options);
  }

  /** Async read checks run under the same writer queue; callback must not enqueue writes. */
  updateTextAsync(rel: string, transform: (current: string, exists: boolean) => Promise<string>, options: CheckedWriteOptions = {}): Promise<void> {
    return this.enqueueWrite(rel, transform, false, options);
  }

  /**
   * 合并式更新 frontmatter：patch 直接修改解析出的 data，
   * 正文（body）一个字节不动。文件不存在时从空文档开始。
   */
  updateFrontmatter(
    rel: string,
    patch: (data: Record<string, unknown>) => void,
    options: { mustExist?: boolean } = {}
  ): Promise<void> {
    return this.enqueueWrite(rel, (content) => {
      const { data, body } = parseFrontmatter(content);
      patch(data);
      return serializeFrontmatter(data, body);
    }, options.mustExist);
  }

  /** Delete only one file, in write order; never traverse symlinked parents. */
  deleteFile(rel: string): Promise<boolean> {
    return this.enqueue(async () => {
      const abs = this.resolve(rel);
      if (abs === this.root) throw new Error("Cannot delete the vault root");
      try {
        let parent = path.dirname(abs);
        while (parent !== this.root) {
          if ((await lstat(parent)).isSymbolicLink()) {
            throw new Error("Cannot delete through a symbolic link");
          }
          parent = path.dirname(parent);
        }
        await unlink(abs);
        return true;
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === "ENOENT") return false;
        throw err;
      }
    });
  }

  /**
   * 更新指定区块标记之间的内容；标记外内容原样保留。
   * - 文件不存在（或为空）时自动创建含该区块标记的骨架；
   * - 文件已有内容但缺少标记时抛 BlockMissingError，且不写文件。
   */
  updateBlock(
    rel: string,
    blockName: string,
    replace: (current: string) => string
  ): Promise<void> {
    return this.enqueueWrite(rel, (content) => {
      const start = `<!-- workasis:${blockName}:start -->`;
      const end = `<!-- workasis:${blockName}:end -->`;
      let target = content;
      if (target.trim() === "") {
        // 空文件视同不存在：创建骨架
        target = `${start}\n${end}\n`;
      }
      const re = new RegExp(
        `(${escapeRegExp(start)}\n)([\\s\\S]*?)(${escapeRegExp(end)})`
      );
      const match = re.exec(target);
      if (!match) {
        throw new BlockMissingError(rel, blockName);
      }
      const inner = replace(match[2]);
      return (
        target.slice(0, match.index) +
        match[1] +
        inner +
        match[3] +
        target.slice(match.index + match[0].length)
      );
    });
  }

  /**
   * 文件不存在时写入初始内容；已有文件（包括空文件）不动。
   */
  async createIfMissing(rel: string, content: string): Promise<void> {
    if ((await this.readTextIfExists(rel)) !== null) return;
    return this.enqueue(async () => {
      const existing = await this.readTextIfExists(rel);
      if (existing !== null) return;
      const abs = this.resolve(rel);
      await mkdir(path.dirname(abs), { recursive: true });
      const tmp = `${abs}.tmp-${process.pid}`;
      await writeFile(tmp, content, "utf8");
      await rename(tmp, abs);
    });
  }

  /** 路径安全：rel 必须是 root 内的相对路径。 */
  private resolve(rel: string): string {
    if (path.isAbsolute(rel) || rel.split(/[\\/]/).includes("..")) {
      throw new Error(`非法的 vault 相对路径: ${rel}`);
    }
    const abs = path.resolve(this.root, rel);
    if (abs !== this.root && !abs.startsWith(this.root + path.sep)) {
      throw new Error(`非法的 vault 相对路径: ${rel}`);
    }
    return abs;
  }

  /** rel 已存在时依次尝试 name-2.ext、name-3.ext……返回首个空闲路径。 */
  private async uniqueRel(rel: string): Promise<string> {
    const ext = path.extname(rel);
    const stem = rel.slice(0, rel.length - ext.length);
    for (let i = 1; ; i++) {
      const candidate = i === 1 ? rel : `${stem}-${i}${ext}`;
      try {
        await stat(this.resolve(candidate));
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === "ENOENT") return candidate;
        throw err;
      }
    }
  }

  /** 串行队列：任何时刻只有一个写任务在跑；单个任务失败不阻塞后续任务。 */
  private enqueue<T>(job: () => Promise<T>): Promise<T> {
    if (VaultStore.paused.has(this.root)) return Promise.reject(new Error("数据目录正在切换，请稍后重试"));
    // API requests construct separate stores for the same vault.
    const next = this.withWriteLease(() => (VaultStore.queues.get(this.root) ?? Promise.resolve()).then(job));
    const settled = next.catch(() => {});
    VaultStore.queues.set(this.root, settled);
    void settled.then(() => {
      if (VaultStore.queues.get(this.root) === settled) {
        VaultStore.queues.delete(this.root);
      }
    });
    return next;
  }

  /** 统一写流程：重读 → 变换 → 临时文件 → rename 原子覆盖。 */
  private enqueueWrite(
    rel: string,
    transform: (content: string, exists: boolean) => string | Promise<string>,
    mustExist = false,
    options: CheckedWriteOptions = {},
  ): Promise<void> {
    return this.enqueue(() => this.writeTextNow(rel, transform, mustExist, options));
  }

  private async writeTextNow(
    rel: string,
    transform: (content: string, exists: boolean) => string | Promise<string>,
    mustExist: boolean,
    options: CheckedWriteOptions,
  ): Promise<void> {
      const abs = this.resolve(rel);
      const content = mustExist ? await readFile(abs, "utf8") : await this.readTextIfExists(rel);
      const checked = options.checked || options.backup || options.expectedText !== undefined;
      if (options.expectedText !== undefined && content !== options.expectedText) throw new VaultConflictError();
      const next = await transform(content ?? "", content !== null);
      if (checked && next === content) {
        await options.afterSave?.(next);
        return;
      }
      await mkdir(path.dirname(abs), { recursive: true });
      const tmp = `${abs}.tmp-${randomUUID()}`;
      try {
        await writeFile(tmp, next, { encoding: "utf8", flag: "wx" });
        if (options.backup && content !== null) {
          // Bound the filename regardless of Unicode expansion or relative path depth.
          const pathHash = createHash("sha256").update(rel).digest("hex");
          const backup = this.resolve(`.workasis-backups/${pathHash}-${randomUUID()}.bak`);
          await mkdir(path.dirname(backup), { recursive: true });
          await writeFile(backup, content, { encoding: "utf8", flag: "wx" });
        }
        // Detection, not OS CAS: use one app writer and pause external writers for batches/restore.
        if (checked && await this.readTextIfExists(rel) !== content) throw new VaultConflictError();
        await rename(tmp, abs);
        await options.afterSave?.(next);
      } finally {
        await unlink(tmp).catch(err => { if (err.code !== "ENOENT") throw err; });
      }
  }
}
