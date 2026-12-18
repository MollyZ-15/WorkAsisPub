const http = require("node:http");
const assert = require("node:assert/strict");
const esbuild = require("esbuild");
const postcss = require("postcss");
const tailwind = require("@tailwindcss/postcss");
const { chromium } = require('../playwright.cjs');

(async () => {
  const bundle = await esbuild.build({ entryPoints: ["tests/goals/taskbook-journal-browser.tsx"], bundle: true, write: false, jsx: "automatic", define: { "process.env.NODE_ENV": '"development"' }, plugins: [{ name: "router", setup(build) { build.onResolve({ filter: /^next\/navigation$/ }, () => ({ path: "router", namespace: "test" })); build.onLoad({ filter: /.*/, namespace: "test" }, () => ({ contents: "export const usePathname = () => location.pathname; export const useRouter = () => ({ refresh() {} });", loader: "js" })); } }] });
  const css = await postcss([tailwind()]).process('@import "tailwindcss" source(none); @source "../../components/goals/GoalJournal.tsx"; @source "../../components/goals/TrendChart.tsx"; @source "../../components/goals/ReuseChips.tsx"; :root { --border:#ddd; --background:#fff; --card:#fff; --primary:#8C7CF0; }', { from: "tests/goals/journal-browser.css" });
  const server = http.createServer((req, res) => {
    if (req.url === "/bundle.js") return res.end(bundle.outputFiles[0].text);
    if (req.url === "/style.css") { res.setHeader("content-type", "text/css"); return res.end(css.css); }
    res.setHeader("content-type", "text/html");
    res.end('<meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/style.css"><div id="root"></div><script src="/bundle.js"></script>');
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const browser = await chromium.launch({ headless: true });
  try {
    for (const width of [1280, 768, 767, 390, 320]) {
      const page = await browser.newPage({ viewport: { width, height: 900 } });
      const errors = []; const writes = []; let fail = true;
      page.on("pageerror", error => errors.push(error.message));
      const measurement = { name: "体重", unit: "kg", value: 60 };
      const entry = { source: "Daily/2026-09-15.md", start: 0, date: "2026-09-15", excerpt: "记录文字", text: "完整记录文字", targets: ["Personal/Goals/a.md"], measurements: [measurement], editable: true, blockId: "wa-note-one", snapshot: "original", sourceHref: "" };
      await page.route("**/api/goals/journal**", async route => {
        if (route.request().method() === "POST") {
          writes.push(route.request().postDataJSON());
          if (fail) { fail = false; return route.fulfill({ status: 500, json: { error: "暂时失败，重试" } }); }
          return route.fulfill({ json: {} });
        }
        return route.fulfill({ json: { entries: [entry], nextOffset: null, series: [{ name: "体重", unit: "kg", points: [{ date: "2026-09-15", value: 60, source: "a", start: 0, text: "x".repeat(500) }, { date: "2026-09-16", value: 59, source: "a", start: 1 }] }] } });
      });
      await page.goto(`http://127.0.0.1:${server.address().port}`);
      await page.getByRole("button", { name: "查看 / 编辑", exact: true }).waitFor();
      assert.equal(await page.locator("form").count(), 0);
      const chart = page.getByRole("img");
      assert.ok((await chart.boundingBox()).height >= 120);
      if (width >= 768) assert.equal(Math.round((await chart.boundingBox()).height), 190);
      await page.getByRole("button", { name: /2026-09-15.*第 1 次/ }).click();
      const tip = page.getByRole("tooltip"); await tip.waitFor();
      const box = await tip.boundingBox();
      assert.ok(box.x >= 0 && box.x + box.width <= width && box.y >= 0 && box.y + box.height <= 900);
      await page.keyboard.press("Escape");
      await page.getByRole("button", { name: "读书", exact: true }).click();
      assert.equal(await page.title(), "goal-a");
      await page.getByRole("button", { name: "查看 / 编辑", exact: true }).click();
      const dialog = page.getByRole("dialog"); await dialog.waitFor();
      assert.equal(await dialog.evaluate(el => el.matches(":modal")), true);
      assert.equal(await dialog.getByLabel("随记日期").isDisabled(), false);
      assert.equal(await dialog.getByLabel("关联目标").isDisabled(), false);
      assert.equal(await dialog.getByLabel("随记日期").inputValue(), "2026-09-15");
      assert.equal(await dialog.getByLabel("关联目标").inputValue(), "Personal/Goals/a.md");
      await dialog.getByLabel("随记日期").fill("2026-09-14");
      await dialog.getByLabel("关联目标").selectOption("");
      const name = await dialog.getByLabel("数值名称", { exact: true }).boundingBox();
      const value = await dialog.getByLabel("数值", { exact: true }).boundingBox();
      assert.equal(Math.round(name.y) === Math.round(value.y), width >= 768);
      await dialog.getByRole("button", { name: "删除原文", exact: true }).click();
      assert.equal(await page.getByText("这会从日记删除整条原文", { exact: false }).count(), 1, "deletion confirmation belongs only to modal");
      await dialog.getByRole("button", { name: "取消", exact: true }).click();
      await dialog.getByLabel("随记文字").fill("修改后的文字");
      await dialog.getByRole("button", { name: "保存修改" }).click();
      await dialog.getByText("暂时失败，重试").waitFor();
      assert.equal(await dialog.getByLabel("随记文字").inputValue(), "修改后的文字");
      assert.equal(await dialog.getByLabel("随记日期").inputValue(), "2026-09-14");
      assert.equal(await dialog.getByLabel("关联目标").inputValue(), "");
      await dialog.getByRole("button", { name: "保存修改" }).click();
      await dialog.waitFor({ state: "detached" });
      assert.equal(writes.length, 2);
      assert.equal(writes[0].operationId, writes[1].operationId);
      assert.equal(writes[1].date, "2026-09-15");
      assert.equal(writes[1].blockId, "wa-note-one");
      assert.equal(writes[1].snapshot, "original");
      assert.equal(writes[1].goalRel, "Personal/Goals/a.md");
      assert.equal(writes[1].targetDate, "2026-09-14");
      assert.equal(writes[1].targetGoalRel, "");
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      assert.deepEqual(errors, []);
      await page.close();
      console.log(`taskbook-journal-browser ${width}px: passed`);
    }
  } finally { await browser.close(); server.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
