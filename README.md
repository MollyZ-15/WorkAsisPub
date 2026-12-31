# WorkAsis

个人管理 + 工作管理的工作台。把**目标、计划、习惯打卡和每日行动**收进同一个「任务书」，数据存在你自己的一个 Markdown 目录里。

本地运行、本地优先、界面中文。可以完全离线跑，也可以按需接几个外部数据源（微信读书、不背单词、苹果日历等）。

---

## 它解决什么

待办清单管不了「今年攒够 80 万」这种目标，习惯 App 又管不了今天具体要做的事。WorkAsis 把两者接在一起：

- **任务书**——一个目标可以靠任务分解推进、也可以靠重复行动推进，打通在同一个工作空间里，不至于目标在一个 App、打卡在另一个 App。
- **数据归你**——所有内容落在你自己的一个 Markdown 目录（**vault**）里，纯文本、可 git、可直接用 Obsidian 打开。应用配置和可重建的索引库也保存在本机。
- **可选 AI**——可启用本地 DSH SDK，向所配置且获准的模型服务发送本次必要资料；不配置也能手写、套模板和完整使用核心功能。

## 功能

### 生活模式（Life）

| 页面 | 路径 | 说明 |
| --- | --- | --- |
| 仪表盘 | `/` | 今日概览：今日行动、最近打卡、临近 DDL、成就与旅行卡片 |
| 任务书 | `/taskbook` | 目标 / 计划 / 习惯的统一工作空间，含日视图 |
| ├ 目标 | `/goals`、`/goals/:title` | 目标分解、进度、贡献来源、随记 |
| ├ 计划 | `/plans` | 为任务排执行日期（精度到天） |
| └ 习惯 | `/habits`、`/habits/:name` | 打卡日历、连击、数量型与次数型行动 |
| 时光轴 | `/timeline` | 日 / 周 / 月 / 年四个尺度的回看 |
| ├ 日记 | `/diary` | 按天记录，支持模板与图片附件 |
| └ 复盘 | `/review` | 周 / 月 / 年复盘，可套模板、可 AI 生成草稿 |
| 成就墙 | `/achievements` | 里程碑与成就，含**旅行足迹地图** |
| 画册 | `/gallery` | 图片合集 |
| 图书馆 | `/library`、`/library/:title` | 书与读后感的书架 |
| 设置 | `/settings` | 个人资料、外部数据源、AI、提醒、vault 位置 |

### 工作模式（Work）

生活模式并列的第二主模式，由地址承载（`/work` 及子路径）。工作域**没有独立的模型**——任务书、目标、仪表盘、时光轴、成就墙与生活域是同一套组件与引擎，只是存储根不同（Life → `Personal/`，Work → `Work/`）。

| 页面 | 路径 | 说明 |
| --- | --- | --- |
| 工作台 | `/work` | 工作域仪表盘 |
| 任务书 | `/work/taskbook` | 目标 / 计划 |
| ├ 目标 | `/work/goals` | 工作目标 |
| └ 项目 | `/work/projects` | 项目视图 |
| 时光轴 | `/work/timeline` | 周 / 月 / 年复盘、绩效、报奖；统一存档、筛选和新建 |
| 成就墙 | `/work/achievements` | 工作成就 |
| 设置 | `/work/settings` | 与生活域同一份内容 |

两个域的 AI 上下文严格隔离。日记识别出的成就可由你明确选择工作或生活归属；归属后才进入对应成就墙。绩效/报奖从选定时间和任务书目标归集工作证据，可复用历史绩效、获奖资料，生成并核验草稿后由你确认保存。

### 外部数据源（全部可选）

在「设置 → 功能扩展」里按需配置，不配的源标记为「未配置」并跳过，不阻塞其他功能。

| 数据源 | 用途 |
| --- | --- |
| 微信读书 | 划线、阅读进度、自动读完 |
| 不背单词（BBDC） | 学习记录，只读 |
| 训记 | 健身训练记录，当天有训练即自动打卡 |
| 苹果日历 | CalDAV 事件同步：导入事件，计划里可建 / 删事件（提醒事项同步已废弃） |

### AI 助手

- AI 功能总开关**默认关闭**，在「设置 → AI」里打开。所有 AI 消费方都有降级路径（套模板、手写、直接跳过），关掉不影响其他功能。
- 缺省后端是 **mock**：只做流式回显，不接真实模型——用来先把界面跑起来。
- 独立 Windows 桌面包通过本地 DSH SDK/MCP 接入 DeepSeek Flash 或 V4 Pro；按设置保存专用 API Key、完成只发送固定词的连接测试，再明确启用。正文在模型实际输出时同步展示，结构化任务只显示安全进度或正文预览，未核验草稿不可作为 AI 完稿归档。详见 [桌面 AI 说明](docs/desktop-sdk.md)。
- 浏览器开发模式可按需启动 `AGENT_BACKEND=dsh` 和 `npm run dev:dsh`；这不是独立桌面包的运行方式。

## 技术栈

- **Next.js 16**（App Router，`NEXT_DISABLE_TURBOPACK=1`）+ **React 19** + **TypeScript**
- **Tailwind CSS 4**，**CodeMirror** 6 做 Markdown 编辑
- **better-sqlite3** 存索引与设置、**SWR** 取数
- **next-auth** v5（单用户，密码或免登录）
- **Vitest** 测试

---

## Windows x64 便携包

从 [Releases](https://github.com/MollyZ-15/WorkAsisPub/releases) 下载通过验收的 Windows **Electron 桌面包** ZIP，完整解压后双击 `WorkAsis.exe`。无需额外安装 Node、npm 或 Docker，不占用本地 TCP 端口、不修改系统代理。默认数据位于 `%LOCALAPPDATA%\WorkAsisPub` 下的 `vault` 和 `data`，应用与数据分离。支持本机 Obsidian，不设置数据同步、不依赖 Ignis 或远程登录。可选 AI 的模型请求需要网络及组织批准。未签名程序需符合公司安全策略。详见 `desktop/electron/README-zh-CN.txt`。

在 Windows x64 构建机（Node 24、PowerShell 7）可使用 `pwsh desktop/electron/package.ps1` 构建并验收解压后的独立桌面程序。

## 快速开始

### 环境要求

- **Node.js 24**
- npm

### 步骤

```bash
npm install
npm run dev
```

打开 http://localhost:3000。**不需要任何配置**：默认免登录，首次访问自动在 `./vault` 建立数据目录、在 `./data` 建立索引库。

想加密码（比如要暴露到局域网）就在 `.env.local` 里填 bcrypt 哈希和会话密钥：

```bash
node -e "import('bcryptjs').then(m=>m.default.hash(process.argv[1],10).then(console.log))" 你的密码
```

```bash
AUTH_SECRET=            # openssl rand -base64 32 生成
AUTH_PASSWORD_HASH=     # 上面命令的输出
```

> ⚠️ **转义陷阱**：`.env.local` 走 Next 的 dotenv-expand，上面生成的哈希里每个 `$` 都要写成 `\$`，否则哈希会被当成变量展开、登录永远失败。

### 配置详解

所有环境变量都可选，`.env.example` 里有逐项注释。要点：

- **外部数据源优先在界面里配**：写进 `app.db`，立即生效。解析顺序统一为 **DB > env > 缺省**，所以界面里填的会盖过 `.env.local` 里的同名变量。
- **vault 想放别处**：在「设置 → 数据」里改，或设 `VAULT_PATH`。

---

## 数据与 vault

vault 是本机普通 Markdown 目录，可以直接用 Obsidian 打开。本地版不配置数据同步；可手动备份 vault 与 data，注意遵守组织的数据管理规定。

```
vault/
├── Personal/              # 生活域数据根
│   ├── Goals/             # 目标（frontmatter 声明来源与指标）
│   ├── Plans/             # 计划
│   ├── Reviews/           # 复盘
│   ├── Library/           # 图书馆
│   ├── Travel/            # 旅行足迹
│   ├── Achievements/      # 成就
│   ├── Attachments/       # 附件
│   ├── taskbook.json      # 任务书设置
│   ├── habits.json        # 习惯定义
│   └── quantities.json    # 数量型行动定义
├── Work/                  # 工作域数据根（另有 wiki/、raw/ 等文档结构）
├── Daily/<年>/<月>/       # 每日记录
├── Templates/             # 日记 / 周 / 月 / 年复盘模板
└── .workasis/             # 应用状态（AI 配置等）
```

规则：

- **改 vault 里的文件是安全的**——它才是事实来源，索引库只是缓存。
- 索引库（`DATABASE_PATH`，缺省 `data/index.db`）**可随时删除**，下次访问自动重建。
- 应用数据库（`app.db`，放首页称呼、外部源凭据、AI 会话）**不可重建**，备份要带上它。

## 常用命令

| 命令 | 作用 |
| --- | --- |
| `npm run dev` | 开发服务器（:3000） |
| `npm run dev:dsh` | 另起 dsh agent 运行时（配合 `AGENT_BACKEND=dsh`） |
| `npm run build` | 生产构建 |
| `npm start` | 跑生产构建 |
| `npm test` | 跑全部测试（Vitest） |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run lint` | ESLint |
| `npm run migrate:vault` | vault 格式迁移 |

## 测试

```bash
npm test          # 全部
npx vitest run tests/taskbook   # 单目录
```

## 部署到其他机器

本项目按本地运行设计。要跑在别的机器上，`npm run build && npm start` 即可（Node 24）；把 `vault/` 与 `data/` 目录一并带上就是你的全部数据。对外暴露前记得配置密码（见「快速开始」）。

## 源码结构

```
app/          路由（页面 + API），(main) 是带侧栏的主布局
components/   按功能分组的 UI（dashboard / taskbook / goals / habits / ...）
lib/          领域逻辑，按功能分子目录（vault / taskbook / goals / habits /
              review / library / travel / agent / weread / bbdc /
              caldav / xunji / settings / stats ...）
server/       dsh agent 运行时、认证代理、策略与插件
scripts/      迁移与维护辅助脚本
tests/        Vitest 测试，镜像 lib/ 结构
docs/         设计文档、调研、ADR
```

`docs/adr/` 记架构决策。

## 许可

MIT。

### Windows 桌面版（Electron + IPC，预览）

桌面版使用独立软件窗口而非启动外部浏览器。业务逻辑、Next.js 页面及
Markdown/SQLite 数据模型与便携 Web 版共用；Electron 将内部虚拟来源
`https://workasis.invalid` 的请求交给独立 Node 子进程的 IPC 通道处理。
虚拟地址不是对外发布的域名，运行时没有 TCP 服务器、无需配置系统代理，
不会自动配置同步、登录云服务或启动 DSH。全量功能仍使用已有业务模块，
不需按页面重写本地 API。

从 Releases 下载桌面版 ZIP，完整解压，双击 `WorkAsis.exe`。若已有旧便携
版，请先关闭旧启动器，两个版本不可同时运行。两者默认数据目录一致
`%LOCALAPPDATA%\WorkAsisPub`，也保留已有自定义 vault 设置。首次在本机
Obsidian 手动打开 vault 文件夹，之后可以使用应用中的打开链接。

Windows x64 构建：`pwsh ./desktop/electron/package.ps1`。构建会执行 IPC
单测、Obsidian 兼容性测试、生产 Next 构建与真实 IPC API 测试；解压最终
ZIP 后由 Electron Chromium 在故障代理配置下验证页面、任务创建、数据持久化、
重启、外部资源隔离和 TCP 监听端口。测试代理只施加于测试窗口，不修改系统策略。
预览版未签名，安装及公司设备使用须遵循企业软件与数据安全政策。
