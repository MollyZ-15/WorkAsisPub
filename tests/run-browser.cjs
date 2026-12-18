// 跑 tests/ 下的浏览器脚本(esbuild 现场打包 fixture → 起一个隔离 HTTP 页 → Playwright 驱动)。
// 这些脚本的 API 全是 page.route 造出来的假数据,不碰真实 vault,也不碰开发服务器,所以可以放心批量跑。
//   node tests/run-browser.cjs            全部
//   node tests/run-browser.cjs rail       只跑文件名里带 rail 的
//   BROWSER_TEST_TIMEOUT=180 node ...     放宽单个脚本的超时(秒,默认 120)
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');

// 不是测试的东西:共用模块,和被别的脚本 require 的样式工具。
const HELPERS = new Set(['browser-styles.cjs', 'playwright.cjs', 'run-browser.cjs']);

// 手动跑的:要真凭据、真 vault,或会去碰线上/常驻服务。批量跑会误伤,列在这里排除。
const MANUAL = new Set([
  'tests/agent/dsh-same-origin.cjs', // 独立 test:ai-entry，需 Caddy 和真实 DSH 进程
  'tests/agent/browser-work-parity.cjs', // 需要 WLA_PASSWORD 和一个跑着的 :3000
  'tests/agent/vault-real-e2e.cjs',      // 起真实 dsh profile 读真实 vault
  'tests/agent/runtime-review3.cjs',     // 起真实的 dsh 运行时
]);

function discover(filter) {
  const found = [];
  const walk = dir => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) { walk(full); continue; }
      if (!entry.name.endsWith('.cjs')) continue;
      const rel = path.relative(root, full);
      if (HELPERS.has(entry.name) || entry.name.startsWith('dbg-') || MANUAL.has(rel)) continue;
      if (filter && !rel.includes(filter)) continue;
      found.push(rel);
    }
  };
  walk(path.join(root, 'tests'));
  return found;
}

const run = file => new Promise(resolve => {
  const started = Date.now();
  const child = spawn(process.execPath, [file], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  child.stdout.on('data', chunk => { output += chunk; });
  child.stderr.on('data', chunk => { output += chunk; });
  const timeout = Number(process.env.BROWSER_TEST_TIMEOUT ?? 120) * 1000;
  const timer = setTimeout(() => {
    // 脚本自己会管浏览器,真卡住时连同孤儿子进程一起收掉。
    try { process.kill(-child.pid, 'SIGKILL'); } catch { child.kill('SIGKILL'); }
    resolve({ status: '超时', output, seconds: (Date.now() - started) / 1000 });
  }, timeout);
  child.on('exit', code => {
    clearTimeout(timer);
    resolve({ status: code === 0 ? '通过' : '失败', output, seconds: (Date.now() - started) / 1000, code });
  });
});

(async () => {
  const files = discover(process.argv[2]);
  if (!files.length) { console.error('没有匹配的浏览器脚本'); process.exit(1); }
  const failures = [];
  console.log(`跑 ${files.length} 个浏览器脚本(单个超时 ${process.env.BROWSER_TEST_TIMEOUT ?? 120}s)\n`);
  for (const file of files) {
    const { status, output, seconds } = await run(file);
    const tail = output.trim().split('\n').filter(Boolean).slice(-3).join(' / ').slice(0, 240);
    console.log(`${status}  ${seconds.toFixed(1).padStart(5)}s  ${file}`);
    if (tail) console.log(`         ${tail}`);
    if (status !== '通过') {
      failures.push(file);
      if (!/chrome-headless-shell/.test(output)) spawnSync('pkill', ['-f', 'chrome-headless-shell']);
    }
  }
  console.log(`\n${files.length - failures.length}/${files.length} 通过`);
  if (failures.length) { console.log('未通过:\n' + failures.map(f => '  ' + f).join('\n')); process.exit(1); }
})();
