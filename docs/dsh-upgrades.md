# 升级 WorkAsis 的 DeepSeek Harness

WorkAsis 锁定 DSH 版本。不要用全局 CLI 修改 WorkAsis 的 profile，也不要用 npm 将记忆插件与 DSH 装在同一依赖树：DSH 自带的插件管理器会把它装在 profile 中。

## 升级前验证清单（2026-11-18 事故复盘）

本次 dsh 0.2.1 → 0.2.2-rc.3 升级导致生产 AI 功能全面不可用，根因是 dsh 内部事件流格式变化未在升级前验证。每次升级 dsh 前必须完成以下检查：

### 1. 流式接口兼容性（本次踩坑）

dsh 的 `session/follow` 事件流在 0.2.2 中不再推送 `assistant/chunk` 的 `text-delta` 事件，改为只推最终的 `assistant/message`（含 reasoning + text 块）。WorkAsis 的 `lib/agent/dsh-native.ts` 只消费 `text-delta`，导致「turn 完成但无输出」误报。

**验证方法**：升级候选版本后，在隔离数据目录启动，手动触发一次 `runTurnStreaming`，确认能收到 text 输出。

**修复模式**：`lib/agent/dsh-native.ts` 的 `runTurnStreaming` 必须同时处理 `assistant/chunk`（旧版）和 `assistant/message`（新版）的 text 块。

### 2. 守卫检查位置兼容性

`server/dsh-plugin/core.mjs` 的 `guardVaultModelCall` 检查 `options.system` 是否包含当前规则。dsh 0.2.2 中普通 loop 请求的 `options.system` 恒为 `undefined`（system 在 `messages[0]`），守卫对普通会话实际失效；但旧版本会把 system 放在 `options.system`，规则不匹配时触发 fail-closed。

**验证方法**：升级后确认守卫对「带旧规则的复用会话」和「全新会话」行为一致，不会误拦。

**修复模式**：守卫应同时检查 `options.system` 和 `options.messages[0]`（若 role 为 system），或对缺失 system 的请求走自愈路径而非硬拦截。

### 3. WebSocket 依赖打包

Next.js 16 的 standalone 构建会把 `ws` 打包进 `.next/server/chunks/`，其可选原生依赖 `bufferutil` 在打包后解析损坏（`b.mask is not a function`），导致所有 WebSocket 流式调用崩溃。

**验证方法**：构建 Docker 镜像后，在容器内执行 `node -e "new (require('ws').WebSocket)('ws://127.0.0.1:3080')"` 确认不抛 `mask is not a function`。

**修复模式**：`next.config.ts` 的 `serverExternalPackages` 必须包含 `'ws'`；`docker-compose.yml` 的环境变量保留 `WS_NO_BUFFER_UTIL: "1"` 作为兜底。

### 4. 进程崩溃后的端口释放

dsh-web 崩溃时若未释放 3080/3084，supervisor 重启会立即 EADDRINUSE，形成死循环。

**验证方法**：在测试环境手动 `kill -9 <dsh-web-pid>`，观察 supervisor 是否能干净退出并让 Docker 重启后端口可用。

**修复模式**：`server/dsh-process-group.mjs` 的 `stopProcessGroup` 必须在 SIGTERM 超时后升级 SIGKILL，确保卡死进程被回收。

### 5. 后台会话复用与 preset

WorkAsis 的「每日鼓励」「复盘」「成就提取」等后台功能复用固定会话 id。dsh 的 complete-prompt preset（如 `standard`）会在 `system-prompt/assemble` 后丢弃插件注入的 `workasis:vault` 规则段，导致守卫 fail-closed。

**验证方法**：升级后连续两天触发同一后台功能，确认第二次调用不因「规则缺失」被拦截。

**修复模式**：对后台会话的守卫拦截改为「补规则副本重进」而非硬失败；或给后台会话使用非 complete preset。

## 升级执行步骤

- `server/dsh-compat.mjs` 负责对接 DSH 的 profile API，并在 Web profile 启用官方插件市场。
- `server/dsh-plugin` 是独立的 `@workasis/dsh-tools` 插件。它声明了宿主 patch 和 Web 客户端入口，由 DSH 作为 bundle 加载。插件需要 WorkAsis 提供回调 URL、密钥和工作区。官方市场是另一个 bundle。
- 项目依赖和 Docker 独立运行时都锁定相同 DSH 版本。升级时同步更新两处清单和 npm 锁文件，以及根目录 pnpm 锁文件。

先在项目根目录用临时依赖树检查候选版。检查会初始化全新的 profile，再用候选 CLI 验证 WorkAsis、官方市场和指定记忆插件的配置能合成，并启动临时 Web 宿主验证工具注册和记忆桥接：

```sh
candidate=$(mktemp -d)
npm --prefix "$candidate" install --save-exact @deepseek-ai/dsh@0.2.2-rc.3
node scripts/check-dsh-upgrade.mjs "$candidate" --memory --boot
```

配置检查通过后，用隔离的 DSH 数据目录启动工作台，确认自定义工具和市场成功加载、可以发起新会话并收到流式回复，再构建 Docker 镜像。不要在真实数据目录上首次验证候选版本。

在当前 WorkAsis 数据目录中安装记忆插件：

```sh
DSH_HOME="$PWD/data/dsh" node node_modules/@deepseek-ai/dsh/lib/bin.js \
  plugin --profile web add @furongjun1999/dsh-memory@0.10.4
```

记忆桥接需要 Python 3.10 或更新版本。WorkAsis 会尝试从 PATH 找到合适的解释器；也可以在运行环境设置 `MDCG_PYTHON`。插件的默认身份是只读 guest；如需写入，按插件自己的身份配置流程启用。
