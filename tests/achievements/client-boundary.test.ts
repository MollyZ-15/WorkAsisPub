import { build } from "esbuild";
import { expect, it } from "vitest";

/**
 * 成就墙页面是 Client Component，它的归属筛选来自 `lib/mode.ts`（纯叶子模块）。
 *
 * 从 `lib/achievements/view.ts` 只能取**类型**——那个模块读 vault，会连带把
 * better-sqlite3 与 sharp 拖进浏览器 bundle。`import type` 会被编译期擦掉，写成运行期
 * 导入就会把服务端依赖带上，这条测试钉住的就是这个区别（与 tests/review/client-bundle.test.ts 同一手法）。
 */
it("成就墙页面打给浏览器时不带服务端依赖", async () => {
  const result = await build({
    entryPoints: ["app/(main)/achievements/page.tsx"],
    bundle: true,
    platform: "browser",
    format: "esm",
    write: false,
    metafile: true,
    logLevel: "silent",
  });

  expect(Object.keys(result.metafile!.inputs)).not.toEqual(
    expect.arrayContaining([
      expect.stringMatching(/lib\/achievements\/view\.ts$/),
      expect.stringMatching(/lib\/vault\//),
      expect.stringMatching(/better-sqlite3|node_modules\/sharp/),
    ]),
  );
});
