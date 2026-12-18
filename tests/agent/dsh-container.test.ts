import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";

// dsh 运行时由应用进程内 spawn(server/dsh-runtime.mjs);
// 本测试守住它的相对 import 闭包全部落在 server/ 内,避免运行时缺文件。
it("ships every relative runtime import of the dsh runtime", () => {
  const pending = ["server/dsh-runtime.mjs"];
  const visited = new Set<string>();
  while (pending.length) {
    const file = pending.pop()!;
    if (visited.has(file)) continue;
    visited.add(file);
    expect(existsSync(file), `Missing runtime dependency: ${file}`).toBe(true);
    const source = readFileSync(file, "utf8");
    for (const match of source.matchAll(/(?:from\s*|import\s*)["'](\.\.?\/[^"']+)["']/g)) {
      pending.push(path.posix.normalize(path.posix.join(path.posix.dirname(file), match[1])));
    }
  }
});
