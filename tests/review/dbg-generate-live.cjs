// 周复盘生成端到端(真服务器 + 真 dsh 运行时):
// 验证流式预览实时增长、无报错、最终落草稿。
// 文件名 dbg- 前缀 = 不进 tests/run-browser.cjs 批量(它需要常驻 :3000 与 dev:dsh)。
//
//   node tests/review/dbg-generate-live.cjs [origin] [id]
//
// 鉴权不走密码:用 next-auth/jwt + AUTH_SECRET 铸本机会话 cookie
// (scripts/dbg-mint-session.ts),纪元声明与正式登录一致。
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const playwright = require(path.join(__dirname, '..', 'playwright.cjs'));

const ORIGIN = process.argv[2] ?? 'http://localhost:3000';
const REVIEW_ID = process.argv[3] ?? '2026-11-W2';
const GENERATION_BUDGET_MS = 240_000;

function mintSessionCookie() {
  const out = execFileSync('npx', ['tsx', 'scripts/dbg-mint-session.ts'], {
    cwd: path.join(__dirname, '..', '..'),
    encoding: 'utf8',
  }).trim().split('\n');
  return out[out.length - 1].trim();
}

(async () => {
  const browser = await playwright.chromium.launch();
  const page = await browser.newPage();
  const failures = [];
  page.on('dialog', d => void d.accept()); // 「重新生成会替换当前草稿」等确认框
  page.on('pageerror', err => failures.push(`pageerror: ${err.message}`));
  await page.context().addCookies([{
    name: 'authjs.session-token',
    value: mintSessionCookie(),
    url: ORIGIN,
  }]);

  await page.goto(`${ORIGIN}/review?id=${REVIEW_ID}`);
  await page.waitForLoadState('networkidle');
  if (page.url().includes('/login')) throw new Error('会话 cookie 未生效,停在了登录页');

  // 复盘嵌在时光轴里(embedded):先退出只读,才看得到生成按钮
  const edit = page.getByRole('button', { name: '编辑', exact: true });
  if (await edit.isVisible().catch(() => false)) await edit.click();
  const generate = page.getByRole('button', { name: /生成初稿|让 AI 重写/ });
  await generate.waitFor({ state: 'visible', timeout: 15_000 });
  const t0 = Date.now();
  await generate.click();

  // 1) 生成中必须先出现状态提示(不是界面空白干等)
  const status = page.getByRole('status');
  await status.waitFor({ state: 'visible', timeout: 10_000 });
  console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s] 状态提示出现: ${await status.textContent()}`);

  // 2) 预览文本必须实时增长(采样两次,第二次更长)——证明流式而非一次性糊出
  const preview = page.locator('[aria-label="复盘生成预览"]');
  await preview.waitFor({ state: 'visible', timeout: 60_000 });
  const len1 = (await preview.textContent()).length;
  console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s] 预览出现,${len1} 字`);
  await page.waitForFunction(
    ({ n, sel }) => (document.querySelector(sel)?.textContent ?? '').length > n,
    { n: len1, sel: '[aria-label="复盘生成预览"]' }, { timeout: 60_000 },
  );
  const len2 = (await preview.textContent()).length;
  console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s] 预览增长到 ${len2} 字(流式正常)`);

  // 3) 完成:预览区消失,进入可编辑草稿,且无错误条
  await preview.waitFor({ state: 'detached', timeout: GENERATION_BUDGET_MS });
  const alerts = await page.getByRole('alert').all();
  for (const a of alerts) {
    const visible = await a.isVisible().catch(() => false);
    const text = (await a.textContent().catch(() => ''))?.trim();
    console.log(`alert: visible=${visible} text=${JSON.stringify(text)}`);
    if (visible && text) throw new Error(`生成报错: ${text}`);
  }
  const confirmButton = page.getByRole('button', { name: /确认保存/ });
  await confirmButton.waitFor({ state: 'visible', timeout: 10_000 });
  const chip = page.locator('[aria-label="复盘状态"], span.rounded-full', { hasText: 'AI 初稿待确认' }).first();
  const chipText = await chip.textContent().catch(() => '(未找到状态徽章)');
  console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s] 生成完成,状态: ${chipText?.trim()}`);

  await page.screenshot({ path: 'review-generate-e2e.png', fullPage: true });
  if (failures.length) throw new Error(`页面脚本错误:\n${failures.join('\n')}`);
  console.log(`E2E 通过:流式预览实时、无报错、草稿已落库(截图 review-generate-e2e.png)`);
  await browser.close();
})().catch(async err => {
  console.error('E2E 失败:', err.message ?? err);
  process.exit(1);
});
