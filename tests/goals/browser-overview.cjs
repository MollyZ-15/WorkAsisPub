const http = require("node:http");
const assert = require("node:assert/strict");
const esbuild = require("esbuild");
// Requires Playwright on Node's module path; screenshot output is optional.
const { chromium } = require('../playwright.cjs');
const path = require("node:path");

(async () => {
  const result = await esbuild.build({
    entryPoints: ["tests/goals/browser-overview.tsx"], bundle: true, write: false, jsx: "automatic",
    define: { "process.env.NODE_ENV": '"development"', "process.env": "{}" },
    plugins: [{ name: "router-boundary", setup(build) {
      build.onResolve({ filter: /^next\/navigation$/ }, () => ({ path: "navigation", namespace: "test" }));
      build.onLoad({ filter: /.*/, namespace: "test" }, () => ({ contents: "export const usePathname = () => location.pathname; export const useRouter = () => ({ refresh() {}, push() {}, replace() {} });" }));
    } }],
  });
  const css = await require("postcss")([require("@tailwindcss/postcss")()]).process(
    '@import "tailwindcss" source(none); @source "../../components"; @source "../../app"; @source "./browser-overview.tsx";',
    { from: "tests/goals/browser.css" },
  );
  const server = http.createServer((req, res) => {
    if (req.url === "/bundle.js") return res.end(result.outputFiles[0].text);
    if (req.url === "/style.css") { res.setHeader("content-type", "text/css"); return res.end(css.css); }
    res.setHeader("content-type", "text/html");
    res.end('<meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/style.css"><style>:root{--background:#FAFAFC;--foreground:#1E1B2E;--card:#fff;--muted:#F5F3FA;--muted-foreground:#8E8B9E;--primary:#8C7CF0;--border:#ECE9F4}body{margin:0;background:var(--background);color:var(--foreground);font-family:system-ui}.progress-track{background:#F3F0FF}</style><div id="root"></div><script src="/bundle.js"></script>');
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({ headless: true });
  try {
    for (const width of [375, 768, 1024, 1280]) {
      const page = await browser.newPage({ viewport: { width, height: 900 } });
      const errors = []; page.on("pageerror", e => errors.push(e.message));
      const base = { year: 2026, status: "active", category: "学习", metric: { source: "library", target: 10 }, progress: { value: 1.2, current: 12, target: 10 } };
      const goals = [
        { ...base, title: "读书 & 写作", rel: "Personal/Goals/2026/读书 & 写作.md", priority: 3, reward: "完成后安排一次期待已久的旅行" },
        { ...base, title: "持续阅读，积累思考与长篇写作素材", rel: "Personal/Goals/2026/direction.md", mode: "direction" },
        { ...base, title: "已完成的阅读目标", rel: "Personal/Goals/2026/done.md", status: "done" },
        { ...base, title: "旧目标", rel: "Personal/Goals/2026/old.md", status: "archived" },
      ];
      let archiveAttempts = 0;
      await page.route("**/api/**", route => {
        const request = route.request();
        const url = new URL(request.url());
        if (request.method() === "PATCH") {
          assert.equal(decodeURIComponent(url.pathname), `/api/goals/${goals[1].title}`);
          assert.equal(url.searchParams.get("domain"), "life");
          assert.equal(url.searchParams.get("year"), "2026");
          assert.deepEqual(request.postDataJSON(), { status: "archived" });
          if (++archiveAttempts === 1) return route.fulfill({ status: 409, json: { error: "归档暂未成功" } });
          goals[1].status = "archived";
          return route.fulfill({ json: { ok: true } });
        }
        assert.equal(request.method(), "GET");
        return route.fulfill({ json: url.pathname === "/api/goals" ? { goals } : { habits: [], quantities: [], rows: [], events: [] } });
      });
      await page.goto(origin);
      await page.getByRole("button", { name: "编辑「读书 & 写作」" }).waitFor();
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `${width}px overflow`);
      assert.equal(await page.getByText(goals[0].reward, { exact: true }).evaluate(el => {
        const text = el.getBoundingClientRect();
        const row = el.closest("li").getBoundingClientRect();
        return text.width > 0 && text.left >= row.left && text.right <= row.right && text.bottom <= row.bottom && el.scrollWidth <= el.clientWidth;
      }), true, `${width}px reward is visible without clipping`);
      const link = page.locator('a[href^="/taskbook?"]').first();
      assert.equal(new URL(await link.getAttribute("href"), origin).searchParams.get("goal"), goals[0].rel);
      const edit = page.getByRole("button", { name: "编辑「读书 & 写作」" });
      await edit.click();
      await page.getByRole("dialog").waitFor();
      assert.equal(page.url(), `${origin}/`, "edit must not navigate");
      assert.equal(await page.getByRole("dialog").getByLabel("名称", { exact: true }).inputValue(), goals[0].title);
      const dialog = page.getByRole("dialog");
      assert.equal(await dialog.getByLabel("名称", { exact: true }).evaluate(input => input === document.activeElement), true);
      const buttons = await Promise.all(["归档目标", "删除目标", "取消", "保存"].map(name => dialog.getByRole("button", { name, exact: true }).boundingBox()));
      assert.ok(buttons.every(box => box && Math.abs(box.y + box.height / 2 - buttons[0].y - buttons[0].height / 2) < 2), `${width}px lifecycle and form actions must share a row`);
      assert.equal(await dialog.getByText("删除目标不会删除习惯、打卡与历史记录；已有计划保留并断开目标关联。").count(), 0);
      await dialog.getByRole("button", { name: "删除目标", exact: true }).click();
      assert.equal(await dialog.getByRole("button", { name: "确认删除目标", exact: true }).isVisible(), true);
      assert.equal(await dialog.getByRole("button", { name: "保存", exact: true }).isDisabled(), true);
      assert.equal(await dialog.getByRole("button", { name: "归档目标", exact: true }).isDisabled(), true);
      await dialog.getByRole("button", { name: "返回编辑", exact: true }).click();
      assert.equal(await dialog.getByRole("button", { name: "保存", exact: true }).isEnabled(), true);
      await page.keyboard.press("Escape");
      assert.equal(await edit.evaluate(button => button === document.activeElement), true);
      await page.getByRole("button", { name: "新建目标", exact: true }).click();
      assert.equal(await page.getByRole("dialog").getByLabel("名称", { exact: true }).inputValue(), "");
      assert.equal(await dialog.getByRole("button", { name: "归档目标", exact: true }).count(), 0);
      await page.keyboard.press("Escape");
      const editArchived = page.getByRole("button", { name: `编辑「${goals[1].title}」`, exact: true });
      await editArchived.click();
      const name = dialog.getByLabel("名称", { exact: true });
      await name.fill("未保存的名称");
      const archive = dialog.getByRole("button", { name: "归档目标", exact: true });
      page.once("dialog", async confirm => {
        assert.match(confirm.message(), /放弃未保存/);
        await confirm.dismiss();
      });
      await archive.click();
      assert.equal(archiveAttempts, 0);
      assert.equal(await name.inputValue(), "未保存的名称");
      page.once("dialog", confirm => confirm.accept());
      await archive.click();
      await dialog.getByRole("alert").filter({ hasText: "归档暂未成功" }).waitFor();
      assert.equal(await name.inputValue(), "未保存的名称");
      page.once("dialog", confirm => confirm.accept());
      await archive.click();
      await dialog.waitFor({ state: "detached" });
      await editArchived.waitFor({ state: "detached" });
      assert.equal(archiveAttempts, 2);
      await page.locator("summary").click();
      assert.equal(await page.getByRole("link", { name: "旧目标 · 2026" }).isVisible(), true);
      assert.equal(await page.getByRole("link", { name: `${goals[1].title} · 2026`, exact: true }).isVisible(), true);
      if (process.env.SCREENSHOT_DIR) await page.screenshot({ path: path.join(process.env.SCREENSHOT_DIR, `goals-${width}.png`), fullPage: true });
      await link.click();
      await page.waitForURL("**/taskbook?**");
      assert.equal(new URL(page.url()).searchParams.get("goal"), goals[0].rel);
      assert.deepEqual(errors, []);
      console.log(`${width}px: layout, edit/new dialogs, archives and taskbook navigation passed`);
      await page.close();
    }
  } finally {
    await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
