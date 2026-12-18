// 浏览器脚本共用的 Playwright 解析。项目没把 playwright 列为依赖（装的是一份全局的），
// 所以这里按 本地依赖 → 常见全局位置 → npx 缓存 的顺序找，找不到就给出能照做的提示，
// 免得每个脚本各自硬编码一个只在本机成立的绝对路径。
const fs = require('node:fs');
const path = require('node:path');

function resolvePlaywright() {
  const tried = [];
  const attempt = spec => {
    tried.push(spec);
    try { return require(spec); } catch { return null; }
  };
  const found = attempt('playwright');
  if (found) return found;

  const home = process.env.HOME ?? '';
  const globals = [
    '/opt/homebrew/lib/node_modules/playwright',
    '/usr/local/lib/node_modules/playwright',
    '/usr/lib/node_modules/playwright',
    path.join(home, '.npm-global/lib/node_modules/playwright'),
    path.join(home, '.local/share/pnpm/global/5/node_modules/playwright'),
  ];
  for (const location of globals) {
    const mod = attempt(location);
    if (mod) return mod;
  }

  // npx 攒下来的那份：只有缓存目录名可循，逐个试。
  const cache = path.join(home, '.npm/_npx');
  if (cache && fs.existsSync(cache)) {
    for (const entry of fs.readdirSync(cache)) {
      const mod = attempt(path.join(cache, entry, 'node_modules/playwright'));
      if (mod) return mod;
    }
  }
  throw new Error(`找不到 playwright。全局装一个即可：npm i -g playwright\n已试过：\n  ${tried.join('\n  ')}`);
}

module.exports = resolvePlaywright();
