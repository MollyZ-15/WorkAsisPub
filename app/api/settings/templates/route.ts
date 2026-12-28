import path from "node:path";
import { appDbPath, vaultPath } from "@/lib/env";
import { vaultContext } from "@/lib/agent/vault-context";
import { VaultStore } from "@/lib/vault/store";
import { ensureSeedDirectory, readSeedText } from "@/lib/vault/seed-files";
import { TEMPLATE_LIBRARY, lookupTemplate, validateTemplateText } from "@/lib/settings/template-library";

function currentVault() {
  const root = path.resolve(vaultPath());
  const state = vaultContext(appDbPath());
  if (state.switching || (state.root && path.resolve(state.root) !== root)) throw new Error("数据目录已切换或正在切换，请刷新后重试");
  return { root, generation: state.generation };
}

export async function GET() {
  try {
    const {root, generation} = currentVault();
    const store = new VaultStore(root);
    const items = await store.withWriteLease(() => Promise.all(TEMPLATE_LIBRARY.map(async item => {
      const text = await readSeedText(root, item.rel);
      const { defaultText, ...definition } = item;
      return { ...definition, content: text ?? defaultText, exists: text !== null, isDefault: text === defaultText };
    })));
    return Response.json({generation, items}, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return Response.json({error: error instanceof Error ? error.message : "无法读取当前仓库模板"}, {status:409});
  }
}

export async function PUT(request: Request) {
  let body: Record<string, unknown>;
  try {
    const value = await request.json();
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error();
    body = value;
  } catch { return Response.json({error:"请求体须为 JSON 对象"},{status:400}); }
  const item = lookupTemplate(body.id);
  if (!item || (body.action !== "save" && body.action !== "reset") || typeof body.generation !== "string" || !(body.expected === null || (typeof body.expected === "string" && body.expected.length <= 1_048_576))) {
    return Response.json({error:"模板、目录或操作参数无效"},{status:400});
  }
  if (body.action === "reset" && body.confirmed !== true) return Response.json({error:"恢复默认需要显式确认"},{status:400});
  const text = body.action === "reset" ? item.defaultText : body.content;
  try { validateTemplateText(item, text); } catch (error) {
    return Response.json({error:error instanceof Error ? error.message : "模板格式错误"},{status:400});
  }
  try {
    const {root,generation} = currentVault();
    if (generation !== body.generation) throw new Error("数据目录已切换，请刷新后编辑新目录模板");
    const store = new VaultStore(root);
    await store.withWriteLease(async () => {
      // Confirm the expected file in the same vault and application write lease.
      // Disk edits by Obsidian are detected, never silently overwritten.
      if (await readSeedText(root, item.rel) !== body.expected) throw new Error("模板已被修改，请重新加载");
      await ensureSeedDirectory(root,item.rel.split("/").slice(0,-1).join("/"));
      if (body.expected !== null) await ensureSeedDirectory(root,".workasis-backups");
      await store.updateText(item.rel, () => text, {expectedText:body.expected as string|null,backup:body.expected !== null});
    });
    return Response.json({ok:true, content:text, isDefault:text===item.defaultText});
  } catch (error) {
    return Response.json({error:error instanceof Error ? error.message : "保存未确认，请刷新重试"},{status:409});
  }
}
