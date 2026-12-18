import dayjs from "dayjs";
import { randomUUID } from "node:crypto";
import { withMilestones } from "../achievements/milestones";
import { parseFrontmatter, serializeFrontmatter } from "../vault/frontmatter";
import { VaultStore } from "../vault/store";

/**
 * 图书馆读写层(spec §4.5):Personal/Library/<title>.md,一本书一个文件,
 * 单作品一条记录(不做多刷日志)。frontmatter 应用字段:
 * author/year/cover/rating/status/progress/started/finished/goal;
 * 正文即观后感(长文 markdown,与 Obsidian 共享同一份文件)。
 * status=done 由 goals 进度引擎自动计入 library 类目标(见 goals/progress)。
 */

export type BookStatus = "reading" | "done" | "want";

/**
 * 微信读书「划线素材」区:weread 同步只追加进 workasis:weread 区块;
 * 观后感编辑器读写时该区整体剥离/保留,正文永不覆盖它。
 */
export const WEREAD_SECTION_RE =
  /\n*## 划线素材\s*\n+<!-- workasis:weread:start -->\n?([\s\S]*?)<!-- workasis:weread:end -->\n*/;

export function splitWereadSection(body: string): {
  review: string;
  bookmarks: string[];
  bookmarkDetails: { quote: string; comment?: string }[];
  section: string;
} {
  const managed = /\n*## 微信读书(?:划线|想法与点评)\s*\n+<!-- workasis:weread-(highlights|thoughts):start -->[\s\S]*?<!-- workasis:weread-\1:end -->\n*/g;
  const sections = [...body.matchAll(managed)].map((m) => m[0]);
  const legacyBody = body.replace(managed, "");
  const m = WEREAD_SECTION_RE.exec(legacyBody);
  const bookmarks = (m?.[1] ?? "")
    .split("\n")
    .map((l) => l.replace(/^-\s*/, "").trim())
    .filter((l) => l !== "");
  const bookmarkDetails: { quote: string; comment?: string }[] = [
    ...bookmarks.map((quote) => ({ quote })),
    ...sections.flatMap((s) =>
      [...s.matchAll(/<!-- wr:([0-9a-f]+):start -->\n([\s\S]*?)\n<!-- wr:\1:end -->/g)].map((record) => {
        const content = record[2];
        const unquote = (text: string) => text.replace(/^> /gm, "");
        if (s.includes("<!-- workasis:weread-highlights:start -->")) return { quote: unquote(content) };
        // The importer uses an unquoted blank line only between abstract and comment.
        const boundary = content.indexOf("\n\n");
        return boundary < 0
          ? { quote: "", comment: unquote(content) }
          : { quote: unquote(content.slice(0, boundary)), comment: unquote(content.slice(boundary + 2)) };
      }),
    ),
  ];
  return {
    review: legacyBody.replace(WEREAD_SECTION_RE, "").trim(),
    bookmarks: bookmarkDetails.map((item) => [item.quote, item.comment].filter(Boolean).join("\n\n")),
    bookmarkDetails,
    section: [m?.[0] ?? "", ...sections].join("\n"),
  };
}

export interface Book {
  workasisBookId?: string;
  wereadBookId?: string;
  wereadPending?: boolean;
  /** vault 相对路径,如 Personal/Library/活着.md */
  rel: string;
  /** 文件名 stem,即书名 */
  title: string;
  author?: string;
  /** 出版年份 */
  year?: number;
  /** 封面图片 URL(可缺,海报墙退回占位图) */
  cover?: string;
  /** 评分 1-5 */
  rating?: number;
  status: BookStatus;
  /** 阅读进度 0-100 */
  progress?: number;
  /** YYYY-MM-DD */
  started?: string;
  /** YYYY-MM-DD;status=done 自动计入 library 目标时按它过滤周期 */
  finished?: string;
  /** ISO timestamp from the latest known reading activity, not sync time. */
  lastReadAt?: string;
  /** 关联目标名 */
  goal?: string;
  /** 正文 = 观后感 markdown(不含「划线素材」区) */
  review: string;
  /** 微信读书划线素材(只追加,weread 同步维护) */
  bookmarks: string[];
  bookmarkDetails?: { quote: string; comment?: string }[];
}

/** 新建/AI 补全后的输入;status 缺省 want。 */
export interface BookInput {
  title: string;
  author?: string;
  year?: number;
  cover?: string;
  rating?: number;
  status?: BookStatus;
  progress?: number;
  started?: string;
  finished?: string;
  goal?: string;
}

/** 作品页局部更新;review 单独走 saveReview(正文整体替换)。 */
export type BookPatch = Partial<Omit<BookInput, "title" | "year">> & { year?: number | null };

export const LIBRARY_ROOT = "Personal/Library";

/** syncthing 冲突副本不是另一本书:它是同一份 frontmatter 的拷贝,计入列表/快照会撞 bookId 身份。 */
export const isSyncConflictCopy = (name: string): boolean => name.includes(".sync-conflict-");

const STATUSES: readonly BookStatus[] = ["reading", "done", "want"];
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isBookStatus(s: string): s is BookStatus {
  return (STATUSES as readonly string[]).includes(s);
}

/** title 用于文件名:去掉路径分隔符;结果为空抛错。 */
export function bookRel(title: string): string {
  const safe = title.replace(/[\\/]/g, "").trim();
  if (safe === "") throw new Error(`非法的书名: ${title}`);
  return `${LIBRARY_ROOT}/${safe}.md`;
}

function optStr(v: unknown): string | undefined {
  return typeof v === "string" && v.trim() !== "" ? v.trim() : undefined;
}

function optNum(v: unknown, min: number, max: number): number | undefined {
  return typeof v === "number" && Number.isFinite(v) && v >= min && v <= max
    ? v
    : undefined;
}

function optDate(v: unknown): string | undefined {
  return typeof v === "string" && DATE_RE.test(v) ? v : undefined;
}

/** 解析一篇书籍文件;损坏/缺字段容错(按 want 处理)。 */
export function parseBook(rel: string, raw: string): Book {
  const m = /^([^/]+)\.md$/.exec(rel.slice(LIBRARY_ROOT.length + 1));
  if (!m) throw new Error(`非法的书籍文件路径: ${rel}`);
  const { data, body } = parseFrontmatter(raw);
  const { review, bookmarks, bookmarkDetails } = splitWereadSection(body);
  return {
    rel,
    title: m[1],
    ...(typeof data.workasisBookId === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(data.workasisBookId) ? { workasisBookId: data.workasisBookId } : {}),
    ...(optStr(data.wereadBookId) ? { wereadBookId: optStr(data.wereadBookId) } : {}),
    ...(data.wereadPending === true ? { wereadPending: true } : {}),
    ...(optStr(data.author) !== undefined ? { author: optStr(data.author) } : {}),
    ...(optNum(data.year, 0, 9999) !== undefined
      ? { year: optNum(data.year, 0, 9999) }
      : {}),
    ...(optStr(data.cover) !== undefined ? { cover: optStr(data.cover) } : {}),
    ...(optNum(data.rating, 1, 5) !== undefined
      ? { rating: optNum(data.rating, 1, 5) }
      : {}),
    status: isBookStatus(String(data.status)) ? (data.status as BookStatus) : "want",
    ...(optNum(data.progress, 0, 100) !== undefined
      ? { progress: optNum(data.progress, 0, 100) }
      : {}),
    ...(optDate(data.started) !== undefined ? { started: optDate(data.started) } : {}),
    ...(optDate(data.finished) !== undefined
      ? { finished: optDate(data.finished) }
      : {}),
    ...(typeof data.lastReadAt === "string" && Number.isFinite(Date.parse(data.lastReadAt))
      ? { lastReadAt: new Date(data.lastReadAt).toISOString() }
      : {}),
    ...(optStr(data.goal) !== undefined ? { goal: optStr(data.goal) } : {}),
    review,
    bookmarks,
    bookmarkDetails,
  };
}

/** 列出全部书籍,按 rel 排序(海报墙自行排序/筛选)。 */
export async function listBooks(store: VaultStore): Promise<Book[]> {
  const out: Book[] = [];
  for (const file of await store.listDir(LIBRARY_ROOT)) {
    if (!file.endsWith(".md") || isSyncConflictCopy(file)) continue;
    const rel = `${LIBRARY_ROOT}/${file}`;
    try {
      out.push(parseBook(rel, await store.readFile(rel)));
    } catch {
      // 单篇损坏不阻塞整体
    }
  }
  return out.sort((a, b) => (a.rel < b.rel ? -1 : 1));
}

export async function readBook(
  store: VaultStore,
  title: string
): Promise<Book | null> {
  const rel = bookRel(title);
  const raw = await store.readFile(rel);
  if (raw.trim() === "") return null;
  return parseBook(rel, raw);
}

function frontmatterOf(input: BookPatch): Record<string, unknown> {
  const data: Record<string, unknown> = {};
  if (input.author !== undefined) data.author = input.author;
  if (input.year !== undefined) data.year = input.year;
  if (input.cover !== undefined) data.cover = input.cover;
  if (input.rating !== undefined) data.rating = input.rating;
  if (input.status !== undefined) data.status = input.status;
  if (input.progress !== undefined) data.progress = input.progress;
  if (input.started !== undefined) data.started = input.started;
  if (input.finished !== undefined) data.finished = input.finished;
  if (input.goal !== undefined) data.goal = input.goal;
  return data;
}

/** 新建一本书;同名文件已存在时自动追加 -2/-3 序号。返回实际 rel。 */
export async function createBook(
  store: VaultStore,
  input: BookInput
): Promise<string> {
  const status = input.status ?? "want";
  const data = frontmatterOf({ ...input, status });
  data.workasisBookId = randomUUID();
  if (status === "done" && data.finished === undefined) {
    data.finished = dayjs().format("YYYY-MM-DD");
  }
  const rel = await withMilestones(store, () => store.writeTextUnique(
    bookRel(input.title),
    serializeFrontmatter(data, "\n")
  ), undefined, false, undefined, () => status === "done");
  await (await import("./progress-runtime")).notifyLibraryProgress(store);
  return rel;
}

/**
 * 局部更新(状态/评分/进度/关联目标等):frontmatter 合并,正文不动。
 * status→done 且无 finished 时自动落今天;status→reading 且无 started
 * 时自动落今天。书不存在抛错。
 */
export async function updateBook(
  store: VaultStore,
  title: string,
  patch: BookPatch
): Promise<void> {
  const rel = bookRel(title);
  const existing = await store.readFile(rel);
  if (existing.trim() === "") throw new Error(`书籍不存在: ${title}`);
  const today = dayjs().format("YYYY-MM-DD");
  const { year, ...fields } = patch;
  const data = frontmatterOf(fields);
  await withMilestones(store, () => store.updateFrontmatter(rel, (fm) => {
    if (year === null) delete fm.year;
    else if (year !== undefined) fm.year = year;
    for (const [k, v] of Object.entries(data)) {
      if (v === undefined || v === "") delete fm[k];
      else fm[k] = v;
    }
    if (patch.status === "done" && fm.finished === undefined) {
      fm.finished = today;
    }
    if (patch.status === "reading" && fm.started === undefined) {
      fm.started = today;
    }
  }), undefined, false, undefined, async () => {
    const { data: current } = parseFrontmatter(await store.readFile(rel));
    const status = patch.status ?? current.status;
    const finished = Object.hasOwn(data, "finished") ? data.finished : current.finished;
    return (current.status === "done" || status === "done") &&
      (status !== current.status || finished !== current.finished || status === "done" && patch.status === "done" && finished === undefined);
  });
  await (await import("./progress-runtime")).notifyLibraryProgress(store);
}

/** 观后感整体替换(自动保存走这里):正文换成 review,「划线素材」区原样保留。 */
export async function saveReview(
  store: VaultStore,
  title: string,
  review: string
): Promise<void> {
  const rel = bookRel(title);
  const existing = await store.readFile(rel);
  if (existing.trim() === "") throw new Error(`书籍不存在: ${title}`);
  await store.updateText(rel, (cur) => {
    const { data, body } = parseFrontmatter(cur);
    const { section } = splitWereadSection(body);
    const parts = [review.trim(), section.trim()].filter((p) => p !== "");
    return serializeFrontmatter(data, parts.length === 0 ? "\n" : `\n${parts.join("\n\n")}\n`);
  });
}
