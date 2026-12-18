const http = require("node:http");
const assert = require("node:assert/strict");
const esbuild = require("esbuild");
const postcss = require("postcss");
const tailwind = require("@tailwindcss/postcss");
const { chromium } = require('../playwright.cjs');

(async () => {
  const bundle = await esbuild.build({ entryPoints: ["tests/goals/journal-browser.tsx"], bundle: true, write: false, jsx: "automatic", define: { "process.env.NODE_ENV": '"development"' }, plugins: [{ name: "router", setup(build) { build.onResolve({ filter: /^next\/navigation$/ }, () => ({ path: "router", namespace: "test" })); build.onLoad({ filter: /.*/, namespace: "test" }, () => ({ contents: "export const usePathname = () => location.pathname; export const useRouter = () => ({ refresh() {} });", loader: "js" })); } }] });
  const css = await postcss([tailwind()]).process('@import "tailwindcss" source(none); @source "../../components/goals/GoalJournal.tsx"; @source "../../components/goals/TrendChart.tsx"; @source "../../components/goals/ReuseChips.tsx"; @source "../../components/goals/RecordingForm.tsx"; :root { --border:#ddd; --background:#fff; --card:#fff; --muted:#eee; --primary:#8C7CF0; }', { from: "tests/goals/journal-browser.css" });
  const server = http.createServer((req, res) => {
    if (req.url === "/bundle.js") return res.end(bundle.outputFiles[0].text);
    if (req.url === "/style.css") { res.setHeader("content-type", "text/css"); return res.end(css.css); }
    res.setHeader("content-type", "text/html");
    res.end('<meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/style.css"><div id="root"></div><script src="/bundle.js"></script>');
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const browser = await chromium.launch({ headless: true });
  try {
    for (const width of [1280, 390]) {
      const page = await browser.newPage({ viewport: { width, height: 900 } });
      const errors = [];
      page.on("pageerror", error => errors.push(error.message));
      let entries = [], posts = [], failPost = true, failGet = false;
      await page.route("**/api/goals", route => route.fulfill({ json: { goals: [] } }));
      await page.route("**/api/goals/journal**", async route => {
        if (route.request().method() === "POST") {
          const body = route.request().postDataJSON(); posts.push(body);
          if (failPost) { failPost = false; return route.fulfill({ status: 409, json: { error: "外部修改，草稿已保留" } }); }
          if (body.action === "create") entries = [{ source: "Daily/2026/09/2026-09-14.md", date: "2026-09-14", start: 10, excerpt: body.text, text: body.text, measurements: body.measurements, blockId: "wa-note-browser", snapshot: "original", editable: true, sourceHref: "obsidian://open?vault=test&file=Daily%2F2026-09-14.md%23%5Ewa-note-browser" }];
          if (body.action === "edit") entries[0] = { ...entries[0], text: body.text, excerpt: body.text, measurements: body.measurements };
          if (body.action === "unlink" || body.action === "delete") entries = [];
          return route.fulfill({ json: { saved: true } });
        }
        if (failGet) return route.fulfill({ status: 500, json: { error: "projection failed" } });
        return route.fulfill({ json: { entries, series: entries.length ? [{ name: "weight", unit: "kg", points: [{ date: "2026-09-14", value: 68.2, source: "d", start: 10 }] }] : [], nextOffset: null } });
      });
      await page.goto(`http://127.0.0.1:${server.address().port}`);
      await page.getByLabel("随记文字").fill("Draft survives");
      assert.equal(await page.getByLabel("数值名称", { exact: true }).count(), 0);
       await page.getByRole("button", { name: "＃数值", exact: true }).click();
      await page.getByLabel("数值名称", { exact: true }).fill("weight");
      await page.getByLabel("数值", { exact: true }).fill("68.2");
      await page.getByLabel("单位", { exact: true }).fill("kg");
       await page.getByRole("button", { name: "保存", exact: true }).click();
       await page.getByRole("status").filter({ hasText: "外部修改" }).waitFor();
      assert.equal(await page.getByLabel("随记文字").inputValue(), "Draft survives");
       await page.getByRole("button", { name: "保存", exact: true }).click();
       await page.getByRole("status").filter({ hasText: "已保存到日记" }).waitFor();
       assert.equal(await page.getByRole("status").count(), 1);
      assert.equal(await page.getByLabel("随记文字").inputValue(), "");
       assert.equal(await page.locator("svg").count(), 1, "a single measurement retains a selectable trend point");
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, "journal must not overflow viewport");
       await page.getByRole("button", { name: "编辑数值 / 文字", exact: true }).click();
       await page.getByRole("button", { name: "移除数值", exact: true }).click();
      await page.getByLabel("随记文字").fill("Updated");
      await page.getByRole("button", { name: "保存修改", exact: true }).click();
       await page.getByText("Updated", { exact: true }).waitFor();
       assert.deepEqual(posts.at(-1).measurements, []);
       assert.equal(posts.at(-1).snapshot, "original");
       await page.locator("summary", { hasText: "更多" }).click();
      await page.getByRole("button", { name: "删除原文", exact: true }).click();
       await page.getByText("独立事件会保留。", { exact: false }).waitFor();
      await page.getByRole("button", { name: "确认删除原文", exact: true }).click();
      await page.getByRole("link", { name: "查看原文 · Obsidian" }).waitFor({ state: "detached" });
      await page.getByLabel("随记文字").fill("Saved even if refresh fails");
      failGet = true;
       await page.getByRole("button", { name: "保存", exact: true }).click();
       await page.getByRole("button", { name: "重试保存与刷新", exact: true }).waitFor();
       assert.equal(await page.getByLabel("随记文字").inputValue(), "Saved even if refresh fails");
       const writes = posts.length;
      failGet = false;
       await page.getByRole("button", { name: "重试保存与刷新", exact: true }).click();
       await page.getByRole("status").filter({ hasText: "已保存到日记" }).waitFor();
       assert.equal(posts.length, writes);
       await page.locator("summary", { hasText: "更多" }).click();
      await page.getByRole("link", { name: "查看原文 · Obsidian" }).waitFor();
      await page.getByRole("button", { name: "解除关联", exact: true }).click();
      await page.getByRole("link", { name: "查看原文 · Obsidian" }).waitFor({ state: "detached" });
      assert.deepEqual(errors, []);
      await page.close();
      console.log(`journal-browser ${width}px: passed`);
    }
  } finally { await browser.close(); server.close(); }
})().catch(error => { console.error(error); process.exit(1); });
