import { vaultPath } from "@/lib/env";
import { VaultStore } from "@/lib/vault/store";
import { ignisUrl } from "@/lib/work/learning/ignis-url";
import {
  createMusing,
  createMusingDir,
  listMusingDirs,
  listMusings,
  readMusing,
  safeMusingPath,
  writeMusing,
} from "@/lib/notes/musings";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function badRequest(message: string): Response {
  return Response.json({ error: message }, { status: 400 });
}

/**
 * GET /api/musings — 随想列表与目录树(仅生活域;随想本身就是生活概念)。
 * ?rel=<路径> 时读单篇正文。
 * ?dirs=1 时列出 Notes 下全部目录(含空目录)。
 */
export async function GET(request: Request) {
  const store = new VaultStore(vaultPath());
  const params = new URL(request.url).searchParams;
  const rel = params.get("rel");
  if (rel) {
    try {
      const content = await readMusing(store, rel);
      if (content === null)
        return Response.json({ error: "随想不存在" }, { status: 404 });
      return Response.json({ rel, content, readOnly: false });
    } catch (error) {
      return badRequest(error instanceof Error ? error.message : "路径非法");
    }
  }
  if (params.get("dirs") !== null) {
    const dirs = await listMusingDirs(store);
    return Response.json({ dirs });
  }
  const items = await listMusings(store);
  const dirs = await listMusingDirs(store);
  return Response.json({ items, dirs, ignisUrl: ignisUrl() });
}

/** POST /api/musings — 新建。body: { topic, title } 建随想并返回 rel;{ dir } 建文件夹。 */
export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return badRequest("请求体须为 JSON");
  }
  if (typeof body !== "object" || body === null) return badRequest("请求体须为 JSON 对象");
  const { topic, title, dir } = body as Record<string, unknown>;
  try {
    const store = new VaultStore(vaultPath());
    if (dir !== undefined) {
      if (typeof dir !== "string") return badRequest("dir 须为字符串");
      await createMusingDir(store, dir);
      return Response.json({ ok: true });
    }
    if (typeof topic !== "string" || typeof title !== "string") {
      return badRequest("topic 与 title 须为字符串");
    }
    const rel = await createMusing(store, topic, title);
    return Response.json({ rel });
  } catch (error) {
    return badRequest(error instanceof Error ? error.message : "新建失败");
  }
}

/** PUT /api/musings — 自动保存整篇覆写。body: { rel, text }。 */
export async function PUT(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return badRequest("请求体须为 JSON");
  }
  if (typeof body !== "object" || body === null) return badRequest("请求体须为 JSON 对象");
  const { rel, text } = body as Record<string, unknown>;
  if (typeof rel !== "string" || typeof text !== "string") {
    return badRequest("rel 与 text 须为字符串");
  }
  try {
    const store = new VaultStore(vaultPath());
    await safeMusingPath(store, rel);
    await writeMusing(store, rel, text);
    return Response.json({ ok: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : "保存失败";
    const status = message.includes("不存在") ? 404 : 400;
    return Response.json({ error: message }, { status });
  }
}
