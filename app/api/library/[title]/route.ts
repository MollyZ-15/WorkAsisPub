import { VaultStore } from "@/lib/vault/store";
import { vaultPath } from "@/lib/env";
import {
  isBookStatus,
  readBook,
  saveReview,
  updateBook,
  type BookPatch,
} from "@/lib/library/library";

function badRequest(message: string): Response {
  return Response.json({ error: message }, { status: 400 });
}

/** GET /api/library/:title — 作品页:元数据 + 观后感正文。 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ title: string }> }
) {
  const { title } = await params;
  if (title.trim() === "") return badRequest("title 不能为空");
  const book = await readBook(new VaultStore(vaultPath()), title);
  if (book === null) {
    return Response.json({ error: "书籍不存在" }, { status: 404 });
  }
  return Response.json(book);
}

/**
 * PUT /api/library/:title — 局部更新:status/rating/progress/started/
 * finished/goal/author/year/cover 合并进 frontmatter;review 整体替换正文
 * (观后感自动保存)。status=done 自动落 finished(无则今天)。
 */
export async function PUT(
  request: Request,
  { params }: { params: Promise<{ title: string }> }
) {
  const { title } = await params;
  if (title.trim() === "") return badRequest("title 不能为空");

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return badRequest("请求体须为 JSON");
  }
  if (typeof body !== "object" || body === null) {
    return badRequest("请求体须为 JSON 对象");
  }
  const b = body as Record<string, unknown>;

  if (b.status !== undefined && !isBookStatus(String(b.status))) {
    return badRequest("status 须为 reading/done/want");
  }
  if (
    b.rating !== undefined &&
    (typeof b.rating !== "number" || b.rating < 1 || b.rating > 5)
  ) {
    return badRequest("rating 须为 1-5");
  }
  if (
    b.progress !== undefined &&
    (typeof b.progress !== "number" || b.progress < 0 || b.progress > 100)
  ) {
    return badRequest("progress 须为 0-100");
  }
  if (
    b.year !== undefined && b.year !== null &&
    (typeof b.year !== "number" || !Number.isInteger(b.year) || b.year < 0 || b.year > 9999)
  ) {
    return badRequest("year 须为整数");
  }
  for (const key of ["started", "finished"] as const) {
    if (b[key] !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(String(b[key]))) {
      return badRequest(`${key} 格式须为 YYYY-MM-DD`);
    }
  }
  for (const key of ["author", "cover", "goal", "review"] as const) {
    if (b[key] !== undefined && typeof b[key] !== "string") {
      return badRequest(`${key} 须为字符串`);
    }
  }

  const patch: BookPatch = {};
  for (const key of [
    "status",
    "rating",
    "progress",
    "started",
    "finished",
    "goal",
    "author",
    "cover",
    "year",
  ] as const) {
    if (b[key] !== undefined) {
      (patch as Record<string, unknown>)[key] = b[key];
    }
  }

  const store = new VaultStore(vaultPath());
  try {
    if (Object.keys(patch).length > 0) {
      await updateBook(store, title, patch);
    }
    if (typeof b.review === "string") {
      await saveReview(store, title, b.review);
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (message.startsWith("书籍不存在")) {
      return Response.json({ error: message }, { status: 404 });
    }
    throw err;
  }
  const book = await readBook(store, title);
  return Response.json(book);
}
