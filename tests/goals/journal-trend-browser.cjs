const http = require("node:http");
const assert = require("node:assert/strict");
const esbuild = require("esbuild");
const postcss = require("postcss");
const tailwind = require("@tailwindcss/postcss");
const { chromium } = require('../playwright.cjs');

(async () => {
  const bundle = await esbuild.build({ entryPoints: ["tests/goals/journal-trend-browser.tsx"], bundle: true, write: false, jsx: "automatic", define: { "process.env.NODE_ENV": '"development"' }, plugins: [{ name: "router", setup(build) { build.onResolve({ filter: /^next\/navigation$/ }, () => ({ path: "router", namespace: "test" })); build.onLoad({ filter: /.*/, namespace: "test" }, () => ({ contents: "export const usePathname = () => location.pathname; export const useRouter = () => ({ refresh() {} });", loader: "js" })); } }] });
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
    for (const width of [1280, 390, 320]) {
      const page = await browser.newPage({ viewport: { width, height: 900 }, hasTouch: width < 500 });
      page.setDefaultTimeout(5000);
      const errors = [];
      page.on("pageerror", error => { errors.push(error.message); console.error(error.message); });
      await page.goto(`http://127.0.0.1:${server.address().port}`);
      const first = page.getByRole("button", { name: /2026-09-01.*第 1 次/ });
      await first.waitFor();
      assert.equal(await page.locator("ol, table").count(), 0);
      assert.equal(await page.getByRole("tooltip").count(), 0);
      await page.getByRole("button", { name: /2026-09-03/ }).hover();
      await page.getByRole("tooltip").waitFor();
      assert.match(await page.getByRole("tooltip").innerText(), /2026-09-03.*67 kg/s);
      await page.getByRole("button", { name: "Outside" }).hover();
      await page.getByRole("tooltip").waitFor({ state: "detached" });
      await first.hover();
      const targetBox = await first.boundingBox();
      assert.ok(targetBox.width >= 44 && targetBox.height >= 44);
      assert.equal(await first.innerText(), "", "point targets have no visible date row");
      const tooltip = page.getByRole("tooltip");
      await tooltip.waitFor();
      assert.match(await tooltip.innerText(), /2026-09-01/);
      assert.match(await tooltip.innerText(), /Morning measurement/);
      assert.equal(await tooltip.getByText(/68\.2 kg/).count(), 1, "tooltip identifies only the selected observation");
      assert.equal(await page.getByRole("button", { name: /2026-09-01.*68\.2 kg/ }).count(), 2, "identical observations retain separate targets");
      const second = page.getByRole("button", { name: /2026-09-01.*第 2 次/ });
      assert.ok((await second.boundingBox()).x > targetBox.x, "same-day points use ordinal spacing");
      assert.equal(await first.getAttribute("aria-describedby"), await tooltip.getAttribute("id"));
      await tooltip.hover();
      assert.equal(await tooltip.isVisible(), true, "tooltip remains hoverable");
      await page.keyboard.press("Escape");
      await tooltip.waitFor({ state: "detached" });
      await page.getByRole("button", { name: "Outside" }).focus();
      await page.keyboard.press("Shift+Tab");
      await tooltip.waitFor();
      assert.match(await tooltip.innerText(), /2026-09-03.*67 kg/s);
      await page.keyboard.press("Shift+Tab");
      assert.match(await tooltip.innerText(), /2026-09-01/);
      await page.keyboard.press("Escape");
      await tooltip.waitFor({ state: "detached" });
      await page.keyboard.press("Tab");
      await tooltip.waitFor();
      await page.keyboard.press("Tab");
      await tooltip.waitFor({ state: "detached" });
      if (width < 500) await first.tap(); else await first.click();
      await tooltip.waitFor();
      const box = await tooltip.boundingBox();
      assert.ok(box.x >= 0 && box.x + box.width <= width, "tooltip fits viewport");
      await page.getByRole("button", { name: "Outside" }).click();
      await tooltip.waitFor({ state: "detached" });
      await page.getByRole("button", { name: /2026-09-02.*第 1 次/ }).click();
      await tooltip.waitFor();
      assert.equal(await tooltip.getByText(/第 1 次.*0/).count(), 1);
      await page.getByRole("button", { name: /2026-09-02.*第 2 次/ }).click();
      assert.equal(await tooltip.getByText(/第 2 次.*0/).count(), 1);
      await page.getByRole('button', { name: /2026-09-04.*single/ }).click();
      assert.match(await page.getByRole('tooltip').innerText(), /Only observation/);
      assert.equal(await page.locator("svg text").count(), 0, "SVG 内无文字");
      assert.equal(await page.getByRole("button", { name: /2026-08-03 · 支出 · 210 元/ }).count(), 1, "柱状图命中按钮存在");
      const firstGroup = page.getByRole("group", { name: "图型" }).first();
      await firstGroup.getByRole("button", { name: "柱状" }).click();
      assert.equal(await page.evaluate(() => localStorage.getItem("trend-chart-kind:weight")), "bar", "图型按指标记忆");
      await page.keyboard.press("Escape");
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      assert.deepEqual(errors, []);
      await page.close();
      console.log(`journal-trend-browser ${width}px: passed`);
    }
  } finally { await browser.close(); server.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
