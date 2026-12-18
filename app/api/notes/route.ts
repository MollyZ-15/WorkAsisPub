import dayjs from "dayjs";
import { fromMarkdown } from "mdast-util-from-markdown";
import { dailyNotesFor, NotesConflictError } from "@/lib/vault/daily";
import { BlockMissingError } from "@/lib/vault/store";
import { isValidDate } from "@/lib/habits/view";

import { vaultPath } from "@/lib/env";

function badRequest(message: string): Response {
  return Response.json({ error: message }, { status: 400 });
}

/** 解析并校验 ?date=；缺省为今天；非法返回 null。 */
function resolveDate(request: Request): string | null {
  const d = new URL(request.url).searchParams.get("date");
  if (d === null) return dayjs().format("YYYY-MM-DD");
  return isValidDate(d) ? d : null;
}

/** GET /api/notes?date=YYYY-MM-DD — 当日生活小记。 */
export async function GET(request: Request) {
  const date = resolveDate(request);
  if (date === null) return badRequest("date 格式须为 YYYY-MM-DD");
  const day = await dailyNotesFor(vaultPath()).readDay(date);
  return Response.json({ date, notes: day.notes });
}

/** POST /api/notes — 追加一条小记。body: { date, text }；date 支持过去日期（补记）。 */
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
  const { date, text } = body as Record<string, unknown>;
  if (typeof date !== "string" || !isValidDate(date)) {
    return badRequest("date 格式须为 YYYY-MM-DD");
  }
  if (typeof text !== "string" || text.trim() === "") {
    return badRequest("text 不能为空");
  }

  const daily = dailyNotesFor(vaultPath());
  await daily.appendNote(date, text.trim());
  const day = await daily.readDay(date);
  return Response.json({ date, notes: day.notes });
}

/** PUT /api/notes replaces the whole visible section using an editor snapshot. */
export async function PUT(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return badRequest("请求体须为 JSON");
  }
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return badRequest("请求体须为 JSON 对象");
  }
  const { date, text, originalNotes } = body as Record<string, unknown>;
  if (typeof date !== "string" || !isValidDate(date)) {
    return badRequest("date 格式须为 YYYY-MM-DD");
  }
  if (typeof text !== "string" || typeof originalNotes !== "string") {
    return badRequest("小记正文和原文须为字符串");
  }
  // Permit existing journal metadata only; replaceNotes verifies this snapshot in the write queue.
  const metadata = /<!-- workasis:(?:created:[^\s]+|event:e_[A-Za-z0-9_-]{8}) -->/g;
  const allowed = [...originalNotes.matchAll(metadata)].map(match => match[0]);
  const withoutMetadata = text.replace(metadata, marker => {
    const index = allowed.indexOf(marker);
    if (index === -1) return marker;
    allowed.splice(index, 1);
    return "";
  });
  if (/<!--\s*workasis:/i.test(withoutMetadata) || fromMarkdown(text.trim()).children.some(
    (node) => node.type === "heading" && node.depth <= 2
  )) {
    return badRequest("小记内请使用三级及以下标题（###），不能包含一级、二级标题或应用区块标记");
  }
  try {
    const notes = await dailyNotesFor(vaultPath()).replaceNotes(date, text, originalNotes);
    return Response.json({ date, notes });
  } catch (error) {
    if (error instanceof NotesConflictError || error instanceof BlockMissingError) {
      return Response.json({ error: error.message }, { status: 409 });
    }
    throw error;
  }
}
