import { structuredResponse, wantsStructuredStream } from "@/lib/agent/structured-response";
import type { StructuredOptions } from "@/lib/agent/structured-consumer";
import { VaultStore } from "@/lib/vault/store";
import { vaultPath } from "@/lib/env";
import {
  createBook,
  isBookStatus,
  listBooks,
  type BookInput,
} from "@/lib/library/library";
import { completeBookMeta } from "@/lib/library/ai";

function badRequest(message: string): Response {
  return Response.json({ error: message }, { status: 400 });
}

/** GET /api/library — 全部书籍(海报墙)。 */
export async function GET() {
  const store = new VaultStore(vaultPath());
  return Response.json({ items: await listBooks(store) });
}

/**
 * POST /api/library — 新建一本书。body: { title, author?, year?, cover?,
 * status?, rating?, goal? };author/year/cover 缺省时 AI 自动补全。
 * 返回最新书单,客户端直接覆盖缓存。
 */
export async function POST(request: Request) {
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
  if (typeof b.title !== "string" || b.title.trim() === "") {
    return badRequest("title 不能为空");
  }
  if (b.status !== undefined && !isBookStatus(String(b.status))) {
    return badRequest("status 须为 reading/done/want");
  }
  if (
    b.rating !== undefined &&
    (typeof b.rating !== "number" || b.rating < 1 || b.rating > 5)
  ) {
    return badRequest("rating 须为 1-5");
  }
  for (const key of ["author", "cover", "goal"] as const) {
    if (b[key] !== undefined && typeof b[key] !== "string") {
      return badRequest(`${key} 须为字符串`);
    }
  }
  if (
    b.year !== undefined &&
    (typeof b.year !== "number" || !Number.isInteger(b.year))
  ) {
    return badRequest("year 须为整数");
  }

  const title = b.title.trim();
  const store = new VaultStore(vaultPath());
  // AI 补全:缺的字段才补,用户显式给的优先
  const needAi =
    b.author === undefined || b.year === undefined || b.cover === undefined;
  async function save(options: StructuredOptions = {}) {
    const meta = needAi ? await completeBookMeta(title, store, undefined, options) : {};

    const input: BookInput = {
      title,
      author: (b.author as string | undefined) ?? meta.author,
      year: (b.year as number | undefined) ?? meta.year,
      cover: (b.cover as string | undefined) ?? meta.cover,
      ...(b.status !== undefined ? { status: b.status as BookInput["status"] } : {}),
      ...(b.rating !== undefined ? { rating: b.rating as number } : {}),
      ...(typeof b.goal === "string" && b.goal.trim() !== ""
        ? { goal: b.goal.trim() }
        : {}),
    };
    options.signal?.throwIfAborted();
    const rel = await createBook(store, input);
    return { rel, items: await listBooks(store) };
  }
  return wantsStructuredStream(request) ? structuredResponse(request, save, "未保存图书，请重试") : Response.json(await save());
}
