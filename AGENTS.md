# WorkAsis 开发指南

本地运行、本地优先的个人工作台。数据落在一个 Markdown 目录（vault）里，
另有一个可重建的 SQLite 索引库。

## 常用命令

| 命令 | 作用 |
|---------|---------|
| `npm run dev` | 开发服务器（:3000），零配置、默认免登录 |
| `npm run dev:dsh` | 另起 dsh agent 运行时（配合 `AGENT_BACKEND=dsh`） |
| `npm test` | 全部测试（Vitest） |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run lint` | ESLint |

## 约定

- 界面与注释使用中文；测试描述沿用现有中英文混合风格。
- 写 vault 结构化数据必须走 `lib/` 里的 writer（带校验、并发与索引更新），
  不允许绕过直接改文件。
- 外部数据源全部「不配即跳过」，新增集成不得阻塞其他功能。

## dsh integration

Run unmodified upstream dsh releases. Never patch, fork, or rewrite dsh internals, including installed or bundled copies. Keep WorkAsis behavior in its adapter, plugins, and configuration using supported dsh interfaces. Keep the runtime version replaceable through configuration and verify compatibility at the adapter boundary so upgrades and rollbacks require no source patches.

--- project-doc ---

<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
