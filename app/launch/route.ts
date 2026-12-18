import { tryAppDbPath } from "@/lib/env";
import { modeHome } from "@/lib/mode";
import { resolveLastMode } from "@/lib/settings/mode";

/**
 * GET /launch — 应用启动落点：按上次使用的模式跳转。
 *
 * PWA 的 start_url 指向这里。之所以不把 start_url 本身做成动态的：manifest 会被浏览器
 * 激进缓存，动态值取不回来；而固定指向 /launch、在请求时再决定去哪，缓存就无害了。
 *
 * 当前模式不由这里决定——它由地址推导（见 lib/mode.ts），这里只负责选一个起点。
 */
export const dynamic = "force-dynamic";

export function GET(_request: Request) {
  const mode = resolveLastMode(tryAppDbPath());
  // 相对 Location:route handler 的 request.url 在 standalone 下是监听地址
  // (0.0.0.0:3000)而非公共 Host——PWA 主屏幕图标经 start_url 进来会被 302 到
  // http://0.0.0.0:3000/...,iOS 报「不允许使用受限制的网络端口」(2026-10-18
  // 生产实测)。相对路径重定向由浏览器按当前入口补全,两入口天然各自闭环。
  return new Response(null, {
    status: 302,
    headers: { Location: modeHome(mode) },
  });
}
