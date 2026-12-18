import { VaultStore } from "@/lib/vault/store";
import { vaultPath } from "@/lib/env";
import { readDiaryTemplate, validateDiaryTemplate, writeDiaryTemplate } from "@/lib/diary/template";

export async function GET() {
  try {
    return Response.json({ content: await readDiaryTemplate(new VaultStore(vaultPath())) });
  } catch {
    return Response.json({ error: "日记模板加载失败，请检查模板仅使用 ### 及以下标题后重试。" }, { status: 500 });
  }
}

export async function PUT(request: Request) {
  let content: unknown;
  try {
    const body = await request.json();
    content = body?.content;
    validateDiaryTemplate(content);
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "模板格式无效" }, { status: 400 });
  }
  await writeDiaryTemplate(new VaultStore(vaultPath()), content);
  return Response.json({ content });
}
