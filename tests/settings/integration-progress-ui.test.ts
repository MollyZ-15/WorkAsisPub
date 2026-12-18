import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFile } from "node:fs/promises";
import { build } from "esbuild";
import { expect, it, vi } from "vitest";
import { LibraryProgressSummary } from "@/components/settings/LibrarySyncSettings";
vi.mock("next/navigation", () => ({ usePathname: () => "/",  useRouter: () => ({ refresh() {} }) }));
it("renders the library loading summary without a separate management entry", () => {
  const html = renderToStaticMarkup(React.createElement(LibraryProgressSummary));
  expect(html).toContain("加载中"); expect(html).not.toContain("<button"); expect(html).not.toContain("<select");
});
it("keeps server authorities out of settings browser bundles", async () => {
  const result = await build({ entryPoints: ["components/settings/WereadCard.tsx", "components/settings/BbdcCard.tsx"], outdir: "/tmp/integration-ui-unused", bundle: true, platform: "browser", write: false, metafile: true, logLevel: "silent" });
  expect(Object.keys(result.metafile!.inputs).some(name => /lib\/library\/progress\.ts|better-sqlite3|lib\/settings\/credentials/.test(name))).toBe(false);
});
