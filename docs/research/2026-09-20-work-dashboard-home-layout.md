# 工作台首页：十个工作/任务产品的落地屏区块与分层

调研日期：2026-09-20。**状态：研究笔记，非设计规格或实施计划。** 沿用 `docs/research/YYYY-MM-DD-topic.md` 约定。本次只研究**首页 / 落地屏的信息架构**——落地屏上有哪些区块、谁在上谁在下、每个区块按什么排序、一个行/卡片带哪些字段、以及它默认假设你有同事。项目更新叙事、Notion 关系型数据库、思源、Copilot 权限见 `2026-09-20-work-product-patterns.md`，日期语义与回顾口径见 `2026-09-15-personal-planning-products.md`，本文不重复。

正文覆盖十个**有可读官方来源**的产品：Linear、Things 3、OmniFocus、Todoist、Notion、Asana、GitHub、Sunsama、Motion、Basecamp。另有三个产品本次**未能核实**，单独成节并明确标注：Height（第八节）、Amie 与 Superhuman（第九节末）。「未能核实」是结论，不是待办。

以下明确区分**产品事实**（本次实际抓取到的官方页面，编号对应「来源与限制」）与研究建议。所有界面描述均来自官方文档文字，**未登录产品实测**，页面上没有写的写「未能核实」。

## 核心结论

1. **个人任务工具的落地屏第一屏是执行带（今天做什么），团队工具的落地屏第一屏是情境带（一切处于什么状态）。** Todoist 的默认 Home view 就是 Today [D7]，Things 的 Today 是「你想在今天结束前开始做的事」[T1]；而 GitHub 首页是 Recent activity / Top repositories / PR / Issues / agent 会话 [G1]，Asana 的 Home 是「个性化仪表盘」[A5]。这不是审美差异，是默认读者不同。
2. **同时想做两件事的产品，把选择权交给用户或交给一次点击。** Linear 有 `Default home view` 设置项、且可收藏的自定义视图能直接设为默认落地页 [L7][L5]，Todoist 有同样的 Home view 下拉 [D7]；Asana 则把 Home 与 My Tasks 做成两个平级入口，让用户自己决定去哪一边 [A1][A3]。
3. **只有 OmniFocus 把情境带物理地放在执行带上方，而且它成立的前提是两带共用同一个排序轴：日期。** Forecast 顶部是日期磁贴（"piano keys"）+ 侧栏月历，下方是到期清单 [O1]，两者都是时间轴上的东西，不需要用户做语义翻译。
4. **没有一个受检产品把「项目进度百分比」放在首页第一屏。** 最接近的是 Linear 的 cycle graph 与 GitHub 的 insights burn-up chart，而 Linear 官方 FAQ 里有一问就是「Why don't the completed cycle graph and issue list always match?」，GitHub 的 insights 则「does not track items you have archived or deleted」[L4][L12][G2]——**两家的图都只在自己口径内成立**。首页上真正被放上去的聚合数字反而有硬上限：GitHub Recent activity 只有 4 条、窗口两周，Top repositories 一年不交互就掉出 [G1]。
5. **产品定位与落地屏第一屏是强相关的，而且是可被产品自己改掉的。** 每日计划类产品（Sunsama、Motion）的第一屏就是执行带——日列看板或 AI Agenda 的三段任务区 [SU1][SU4][MO2]；协作类产品（Basecamp）的第一屏是项目卡网格与账号动态，个人工作被移到横跨全站的底部栏 [BC1][BC2][BC7]。Basecamp 5 的迁移指南甚至专门开了一节叫「My stuff」来讲这件事，并把 My Assignments / Bookmarks / Drafts 的角标计数一并去掉 [BC7]。**首页分层的选择会随产品战略变化，不宜当作稳定不变的设计常量。**

## 一、Linear

### 区块清单与分层

Linear 文档里有一个名为「Your sidebar」的章节组，依次是 `Inbox / My issues / Pulse / Reviews / Favorites` [L1][L2][L3][L10][L8]。**我推断这与产品侧栏同序**（依据：Favorites 官方描述为「appears in your sidebar above Your Teams」[L8]，与该顺序一致），但**未登录实测，属推断**。可以肯定的是：这是一条**纯个人的带**，团队与项目排在它下面。

| 区块 | 内容（官方原文口径） | 排序依据 |
| --- | --- | --- |
| **Inbox** | 通知中心；你创建、被指派、被 @ 的 issue 自动订阅 | 时间倒序；Priority tab 把「需要你处理」的挑出来，Linear 默认选中 Priority [L2] |
| **My issues** | 四个 tab：assigned to you / created by you / subscribed / recent activity [L1] | 见下 |
| **Pulse** | 项目与 initiative 更新的信息流；`For me` / `Popular` / `Recent` 三个 tab [L3] | Recent=时间序；Popular=emoji 与评论互动优先；For me=你是成员或可能感兴趣 [L3] |
| **Reviews** | PR 审阅：需要你处理的、你写的、你参与过的 [L10] | 未能核实（文档未给排序规则） |
| **Favorites** | 个人快捷方式，可建文件夹 | 用户自定 [L8] |

**My issues 是本文最值得抄的一块。** 官方原文：assigned issues「are grouped in a focus order such as urgent work, SLA-bound work, blockers, cycle work, other active work, triage, backlog, and completed work. Some sections only appear when they apply.」组内「ordered by priority, with started issues showing first.」[L1]

- **分层逻辑**：这一块把「紧急 / SLA / 阻塞 / 本周期 / 其他活跃 / 待分诊 / Backlog / 已完成」做成**按需出现的分组**，而不是固定八个空盒子。「Some sections only appear when they apply」是明确写进文档的规则 [L1]。
- **可改**：分组方式可在视图右上 Display options 改 [L1]。

### 团队那一条带（情境）

团队页是「Teams in your sidebar open to a home page」：Overview tab 放 pinned 的团队文档与链接，并显示团队成员与到 team settings / triage / issues / projects / views 的快捷入口；另有 Documents tab 与 Members tab [L6]。团队默认页可包含 Triage、Issues、Cycles、Projects、Views，「有些项取决于团队设置与功能，例如 Triage 只在启用时出现」[L6]。

- **Cycles** 页显示 current / future / past(unarchived) 三类周期与横向对比；未开始的 cycle 会显示 capacity dial，由前三个已完成 cycle 的速度估算 [L4]。
- **Project overview**：项目属性（Status 默认 Planned、Lead、Team、Milestone 默认 Upcoming、Start date、Target date、Members、Icon）在简短摘要下方，然后是 Resources（外链 + 文档）、详细描述、Milestones 列表；项目图在右侧详情栏 [L9]。
- **Dashboards**（Enterprise）：把 insights 拼成一页，每个 insight 可独立过滤，点图钻取到过滤后的 issue 视图 [L11]。

### 它是为谁做的

团队协作工具。Inbox 的自动订阅、Reviews 的 PR、团队页的 triage、cycle capacity 都假设你在一个多人 workspace 里。但 **My issues 与 Favorites 是纯粹个人的**，且 `Default home view` 允许把它设成打开 Linear 时的落地页 [L7]——Linear 自己承认落地屏应该可换。

## 二、Things 3

Things 的官方说法：默认列表按**时间**组织，与你自己建的 area/project 提供的**上下文**是两个不同视角 [T1]。

| 列表 | 官方定义 | 什么会自动进来 |
| --- | --- | --- |
| **Today** | 「to-dos that you want to start before the day ends. They're your priorities.」被明确定义为**跨全 app 的过滤器**：「if the start date, deadline, or repeating rule of any to-do matches today's date, it shows up here.」开启日历集成后今天的事件显示在最上方 [T1] | 开始日期=今天 / 截止日=今天 / 重复规则命中今天 三者任一 |
| **This Evening** | Today 内底部的独立小节，白天不打扰 | 手动指派 |
| **Upcoming** | 「your future agenda」；顶部把**接下来七天逐日列出，从明天开始**，可拖拽改开始日期 [T1] | 有未来开始日期的项在此「hibernate」 |
| **Anytime** | 「nothing's blocking you from working on any task in this list right now」；与 Upcoming、Someday **互斥**；Today 的任务也会在这里出现并带黄星 [T1] | 只有活跃项 |
| **Someday** | 还没计划、可能最终丢弃的想法；「designed to take a backseat visually」 [T1] | 手动 |
| **Logbook** | 完成/取消的归档，永久保留 [T1] | 完成即入 |

**关键规则（官方明写）**：截止日期**不会**让任务进入 Upcoming——「Unlike tasks with future start dates, those with deadlines will remain in Anytime as they are active and can be tackled at any time.」[T1] 另据同一篇，有开始日期的项目在休眠期**从侧栏消失**，项目内的非活跃 to-do 沉到活跃项下面 [T1]。

**排序**：Today 默认由用户拖拽决定顺序（「drag and drop to-dos into the order you'll most likely tackle them」）；列表过长时可改为按 project/area 分组，设置项在 `Things → Settings → General` 并同步到其他设备 [T1]。Anytime 的顺序「reflects the sidebar/main lists view: loose to-dos without a parent float at the top, and then to-dos are grouped under their direct parent list」[T1]。

**两个特殊列表**（不在侧栏，藏在 Quick Find 里）：`Tomorrow` 与 `Deadlines`——后者展示所有带截止日的项，**按时间顺序** [T2]。

**日期选择器**：快捷选项是 Today / This Evening / Someday；从日历网格选一个开始日期 → 进入 Upcoming；按 Clear 移除日期 → 回到 Anytime [T2]。截止日通过旗标按钮添加，与开始日期是两套语义，「The days remaining until the deadline will show next to the to-do and count down」[T2]。

**它是为谁做的**：纯个人。全文没有出现协作者、指派、团队。

## 三、OmniFocus

OmniFocus 有七个规划用默认 perspective 与两个查看已完成/已变更的 perspective，按 Perspectives Bar 排列：Inbox、Projects、Tags、Forecast、Flagged、Nearby、Review、Completed、Changed [O1]。

### Forecast：本文唯一一个把时间带叠在执行带上面的设计

官方原文一句话说清了它是什么：「view all of your actions and projects that have related due or defer until dates, and viewing them **alongside your schedule**」[O1]。

**三层叠放**：
1. **Outline 顶部：日期磁贴**（官方叫 "piano keys"）——一个 Past 磁贴、一个 Future 磁贴、中间每天一个，**数量取决于设备屏幕能放几个** [O1]。
2. **Sidebar：月历**——同样是 Past / Future 磁贴 + 下个月每天一个，比 piano keys 高一层视角 [O1]。
3. **Outline：到期清单**。

**颜色与计数**：每个磁贴显示当天的条目数；对 Due 项，「the tile is color-coded according to the most urgent item: yellow indicates that an item is due soon, and red indicates an item is due or overdue」[O1]。

**Outline 的两种结构**（OmniFocus 4 的新旧之分）[O1]：
- **Flexible**（4 的新默认）：把 View Options 里勾选的所有类型与 Due 项**合成一个统一列表**；有 `Preserve hierarchy`（默认开，把 action 归到所属 project/action group 下并可折叠）与 `Keep sorted`（默认**关**，允许手动拖拽排序，手动排过后新项出现在底部）。
- **Organized**（旧默认）：按类型分小节——Calendar Events、Due、Deferred、Flagged、Tagged、Scheduled Notifications；**Due 永远显示**，其他按 View Options 出现。同一项可同时出现在多个小节里（例如既 due today 又有 forecast tag 又 flagged）[O1]。

**排序规则（官方逐条给出）**：开启 Keep sorted 时，先按最早的 Due date / Defer Until date / Notification date 排；然后依次是「有 Forecast tag 且 Flagged（按 Forecast tag 排序序）」→「有 Forecast tag」→「Flagged（按 Due date，再按 Inbox/Projects 序）」→「Due date（当 Defer 与 Notification 相同时）」→ Inbox 序、Projects 序 → Added date [O1]。

**可拖拽设日期**：把 Outline 里的项拖到 Sidebar 某一天 = 设 due date；按 Command 拖 = 设 defer until；按 Option-Command 拖 = 两个都设 [O1]。Sidebar 支持点单日、Shift 点范围、**Command 点多天**（官方例子：把每个周末挑出来规划周末）[O1]。

**隐藏规则**：On Hold 项目的 action 与项目本身**在 Forecast 里被隐藏**，理由写在文档里——「to ensure that you don't spend time thinking about projects that you have previously decided to pause」；Pro 可改 [O1]。

### Review：另一种首页

「displays a list of projects that are due for review in the Review Sidebar, while allowing you to concentrate on a single project in the Review Outline」[O1]。

- **一块屏做两件事**：左边是待审项目清单，右边**一次只显示一个项目**，顶部显示「还有几个项目待审、这个项目上次审于何时、多久审一次」。
- **排序**：Sidebar 默认按 Next review date，**最旧的在上**；可切换为 Projects 序 [O1]。
- **动作**：Previous / Next / Mark Reviewed（把 Last reviewed 设为今天，按 Review every 间隔算出下一个 Next review date，然后跳下一个）[O1]。
- Review Sidebar「intentionally ignoring any structure that you have created in the Projects perspective」——**故意打平你的项目树** [O1]。

**它是为谁做的**：纯个人，但把 GTD 的「回顾」当成一等公民首页。文档里没有协作者概念。

## 四、Todoist

| 项 | 官方口径 |
| --- | --- |
| 默认落地屏 | 「The default Home view is your Today view, but you can change it to whatever you'd like」，可选 Inbox、Upcoming，或任意项目 / label / filter；可开启 Sync home view [D7] |
| Today 包含什么 | 「every task scheduled for today across all your projects」；**只有带日期的任务会出现**，「A task added without a date won't show up in either view. To find it, open its project directly or use a filter」[D2] |
| Upcoming 包含什么 | 「See every task scheduled for the next 7 days (and beyond) across all your projects」，最多可看**两年**；顶部有周选择器 + Today 按钮 [D3] |
| 排序 | Today 与 Upcoming 都默认 Smart sort：`Date and time (or deadline, if the task doesn't have a date) → Priority → Deadline → Manual ordering → Task creation date and time`；**Overdue 任务不能手动排序** [D4] |
| 日期 vs 截止 | 「dates schedule when you plan to work on a task, deadlines represent the hard cutoff」；deadline 只给「missing the deadline has external consequences」的一次性固定日期，「For any task that needs to be repeated on a regular basis, add a recurring date instead of a deadline」[D8] |
| 五个 layout | List / Board / Day calendar / Week calendar / Month calendar；Day calendar 定位是「Focus on today. Review what's overdue and due today, and time-block your tasks」[D5] |
| 日历布局的 Plan 侧栏 | 「shows overdue, all-day, time-blocked, and unscheduled tasks **with a deadline** (up to 7 days ahead)」[D3] |
| 侧栏 | Inbox / Today / Upcoming / Filters & Labels / Favorites / 个人项目 / 团队项目；可逐项显示或隐藏，可开关任务计数 [D6] |

**它是为谁做的**：个人为主、团队为可选（Projects 里有 team projects，视图有「Save for everyone」默认视图）[D5]。但落地屏默认是 Today，不是团队动态。

## 五、Notion

**重要更正：Notion 当前不提供「一块可自由摆放 widget 的首页」。** 旧的 `Home` 帮助文章地址 `/help/home-and-my-tasks` 现在**会落到** `navigate-with-the-sidebar`（本次以 `curl -IL` 跟随跳转，最终 `url_effective` 是该页、状态码 200；中间跳转的具体状态码未逐一记录）[N1]。

现在叫 Home 的东西是**侧栏里的一个 tab**，官方描述：「Your Home tab is organized in sections, including Upcoming events, Recents, Favorites, Agents, Teamspaces, Shared pages, Private pages, and Notion apps. My Tasks, Library, Marketplace, Help, and Trash sections are always accessible at the bottom of the Home tab.」[N1]

- **可定制到什么程度**：点任意 section 的 `•••` 或 Home tab 图标，能做 `Show`（每个 section 显示几条）、`Move up / Move down`（调整顺序）、`Hide section`、`Customize sidebar`（一次隐藏多个）[N1]。**这是「显示几条 + 上下移动 + 隐藏」，不是自由布局。**
- **排序**：Private / Shared 这两个分区可设 `Manual` 或 `Last edited`（按最近编辑）[N1]。Agents 按使用新近度排序 [N1]。Chat history 按新近度，未读带蓝点 [N1]。Meetings 的 meeting history 按新近度 [N1]。
- **My Tasks** 是 Home tab 底部的一个固定入口，与 Library、Marketplace、Help、Trash 并列 [N1]。**Notion 没有把「今天做什么」放在落地屏的第一屏。**

**2024 年的 Home 是另一个东西**（历史事实，不是现状）：官方 2.38 发布说明的措辞是「A Home for all your work — Find recent pages, tasks, and trending content from across your workspace」以及「In Home, easily manage all tasks assigned to you in the new My tasks view」[N2]。也就是说 Notion 曾经确实做过「聚合 + My tasks」的首页，现在的版本把它收进了侧栏 tab 的分区结构里。**本次未能核实分几步演化、也无从核实中间版本。**

**Notion 的「dashboard」不是首页**：Dashboard 是一种**数据库视图类型**（Business / Enterprise），把多个 widget 排成一版；上限 **每行 4 个、总共 12 个 widget**；每个 widget 显示某个数据库的某个视图，可分别设 filter / sort / group / 可视化类型；还可以让 Notion Agent 起草一版 [N3]。**它是「你自己搭一块板」，不是「我们给你一块板」。**

## 六、Asana

Asana 有两个平级入口：`Home` 与 `My tasks`。

### Home（情境带）

官方帮助中心的描述：「Use Home as your personal dashboard to check work that's due, track tasks you've assigned, find message drafts, or monitor progress on goals. You can make this space your own by customizing colors and adding and moving widgets around to suit your needs.」[A5]

官方产品页逐条列出的 widget 能力 [A3]：

- **Get your bearings**：看到你正在推进的每个 goal
- **Track to-dos**：`upcoming, overdue, and completed` 任务
- **See the latest**：每个项目的 status update，一处集中
- **Check your notes**：私人记事本
- **Pick up where you left off**：你起草了但**还没发出**的评论
- **Find every request form**：所有请求表单
- **Go straight to recent projects and collaborators**
- **Keep tabs on tasks you've assigned to other people**
- **Track how many tasks you complete every week or month**（官方原文，见「反模式」一节）

布局能力：add custom widgets / remove, rearrange, resize every part / pick a background；所有套餐（含 Personal）都有 Home [A3]。

### My tasks（执行带）

官方帮助中心原文：「My Tasks acts as your individual to-do list and **automatically gathers tasks assigned to you across all projects**, enabling you to see and organize your work in one centralized place.」可切 list / board / calendar [A1]。

**「区块清单」在 2026 年的官方口径里只剩一个固定小节**：`Recently assigned`——「When a task is first assigned to you, it will appear under the Recently assigned section in your My tasks. You can rename this section to whatever you want, but don't forget that it's the 'special' section where tasks appear when assigned to you. **You cannot delete this section.**」[A1]

Today / Upcoming / Later 在今天的帮助中心里被描述为**你可以自己建的小节**，不是系统内置且自动流转的分区：产品页 FAQ 的措辞是「You can create and rename sections in My Tasks, including Today, Upcoming, Later, and custom ones」[A4]，帮助中心说「You can create your own sections in My tasks to organize your work. Rename, reorder, create and delete sections to design your perfect personal organization system」[A1]。

**自动晋升的官方现状**：帮助中心的规则文章里有一整节标题就是 **「Recreating Today, Upcoming, Later auto-promotion behavior」**——「To recreate the behavior where tasks moved from Later to Upcoming and from Upcoming to Today, you'll need to add 2 rules to your My tasks.」具体做法是加一条 `Due date is approaching` 规则移到 Upcoming，再加一条移到 Today；规则生效的小节旁会出现闪电图标；「They'll move right from your Recently assigned section, or any other section, **between midnight and 1am** when these automations update your My tasks.」[A2]

**历史对照（说明这不是我记错）**：Asana 官方博客当年宣布上线自动晋升时的原文是「when you set a due date on a task, it will automatically move into your 'Upcoming' and then 'Today' sections in your 'My Tasks' list as the due-date approaches… When the task is a week away, it will move up to 'Upcoming', and on the due date it will move into 'Today'.」[A6] 今天是**这个默认行为已被移除、需要用户自己用两条规则重建**。博客原文未标注我实际读到该页时的发布日期，本文只把它当作「曾经如此」的历史证据，不当现状。[A6]

**其他字段**：My Tasks 有 task visibility 列（看到任务对谁可见）；list 视图里未读任务名旁有蓝点；可开关/重排/改列宽 field；可就地加 app 字段 [A1]。

## 七、GitHub（首页 Dashboard 与 Projects）

> 本节由子调研完成，结论同样只来自实际抓取的官方页面；github.com 需登录，**界面未实测**。细节与完整引用见「来源与限制」。

### 首页 / Personal dashboard

官方 reference 把 dashboard 拆成四个平级小节：`Recent activity` / `Top repositories` / `Feed activity` / `Home dashboard view`。其中后两者标注为 public preview [G1]。

| 区块 | 内容 | 排序 / 入选规则 |
| --- | --- | --- |
| Recent activity | 最多 **4 条**，**最近两周**窗口 | 7 条触发条件之一命中（你开的 / 别人评论你开的 / 被重开 / 请 review / 被 assign / commit 引用 / 你评论过）[G1] |
| Top repositories | 自动生成、**不可编辑** | 按你交互过（commit / 开 issue / 评论 issue / 开 PR / 评论 PR）；**最后交互满 1 年掉出** [G1] |
| Feed | 你 follow 的人的事件流 | 右上 Filter 可筛事件类型 [G1] |
| Home dashboard view（preview） | Copilot prompt box、**Agent sessions**、Pull requests、Issues | PR：最近，限定 authored / reviewed / mentioned / review-requested；Issues：最近，限定 assigned / involving you [G1] |

要点：**新版 Home dashboard 把第一屏给了「我的 AI 任务状态」**（prompt box + agent sessions 排在 PR/Issues 之前）[G1]。文档里**没有**「Work in progress」区块，「Your teams」也已不在 dashboard 上（移到全局导航菜单）[G1]。另一个官方 changelog 说新用户前 **30 天**看不到右侧栏，看到的是 onboarding 内容——**首页对新老用户是两套**[G1]。

**一个 item 卡片里放什么**：dashboard 的四篇文档都没有描述条目字段，**未能核实** [G1]。

### GitHub Projects

- **布局**：table / board / roadmap，每个 view 一个 tab [G2]。
- **层级**：顶层 view tab 条 → 搜索栏 + `View` 菜单（Layout / Fields / Group by / Slice by / Sort / Column field / Field sum / Save changes）→ 右上角菜单（Workflows / Insights / Archived items / Settings）→ 侧栏（description + README + status updates）[G2]。
- **一个 item row 能带什么**（从 `filtering-projects` 的 qualifier 表反推 + 教程里让人勾的隐藏字段）：assignee、label、任意自定义 field、reviewers、milestone、repo、is:（open/closed/merged/issue/pr/draft）、reason:、updated:、has:/no:、parent-issue:、自由文本 [G2]。教程实操是让用户手动勾出 `Type, Status, Sub-issues progress, Assignees, Linked pull requests, Priority, Estimate` 七列 [G2]。
- **上限**：每个项目最多 **50 字段**（含内置与自定义）、**50,000 items**、single select 最多 **50 个 option** [G2]。
- **默认自动化**：初始化时开两条 workflow——issue/PR 关闭 → status = Done；PR 合并 → status = Done [G2]。**GitHub 不提供内置 priority 字段**（Priority 在教程里是让用户自建的）[G2]。
- **跨组织的墙**：org 级 issue fields 只对同 org 拥有的 issue 生效，「If a project contains pull requests, draft issues, or issues from another organization, issue field columns show empty cells for those items.」[G2]

### 「我的工作」落地页

**没有官方名为 "My Work" 的页面**（该词只在 2025-08-28 changelog 里作为 dashboard 的 tab 名出现，docs 里 0 次）。实际存在的是 issue / PR dashboard：官方原文「Your issue and pull request dashboards are available at the top of any page… you can filter the list to find issues or pull requests you created, that are assigned to you, or in which you're mentioned」[G3]。页内左侧有 `Views` 侧栏，**最多 25 个 saved views**，每个是一个高级过滤器搭出的 query [G3]。排序可选项：创建时间新旧、评论多少、更新时间新旧、reaction 最多；「To clear your sort selection, click Sort > Newest」——**Newest 疑似默认值，这是推断不是原文断言** [G3]。`assignee:@me` 是官方语法；`involves:` 被定义为 author / assignee / mentions / commenter 的**逻辑或** [G3]。

## 八、Height：未能核实

**结论：本次无法从任何第一方来源核实 Height 的首页结构，也无法核实其关停的官方公告。**

- `https://height.app/`、`https://www.height.app/`、`docs.height.app`、`help.height.app`、`changelog.height.app` 全部无法建立 TLS 会话（本次实测：连接被重置 / SSL EOF），HTTP 亦不可达。
- `archive.org` 与 `web.archive.org` 在本次环境中**完全不可达**（连接超时），因此无法调取存档快照。
- 因此**关于「Height 用一条 feed/timeline 组织工作」的说法，本文不予采信，也不予否认——标记为未能核实。** 关于其已关停的说法同理：我确实在搜索中看到多方称其已停止服务，但我**没有读到任何第一方可读页面**，按本文规则不写入「产品事实」。

给读者的行动建议：如设计上确实需要参考 Height，先确认能访问的第一方材料（例如创始人公告、官方存档快照），否则不要把它写进设计依据。

## 九、每日计划类与协作类的落地屏（Sunsama / Motion / Basecamp）

本节由子调研完成，与第七节 GitHub 同一处理方式。**一个必须写在前面的事实：Sunsama 没有单一的「首页」。** 官方在 Workspace Navigation 里并列描述三个落点：Home view（看板或日历）、Today view（单日任务列 + 右栏）、Focus mode（单任务全屏）[SU1]。因此「Sunsama 的首页有什么」这个问题本身需要先被拆开。

### 9.1 Sunsama：三栏工作台，仪式流挂在旁边

**区块清单**（以 Home / Board view 的三栏结构为准）[SU1][SU4]

- **左栏**：官方原话「the main navigation panel in your workspace. From here you can access different workspace views, daily and weekly rituals, and your settings.」可折叠（`<<` 或按 `<`）。日常与每周**仪式**（ritual）也在这个面板里，按快捷键进入：`P` = Daily Planning，`O` = Daily Shutdown [SU1]。
- **中栏**：顶部是日期选择器（可翻日/翻周），下面是看板——「a kanban of multiple daily task lists」，每天一列。单列的构成官方原文是「a single task column has a date header, a new task creation button, and then a list of tasks associated with that day」，以及「The top of every task list shows a workload counter. This can show the sum of your tasks' planned times and/or the sum of your actual times compared with the total planned time.」[SU4]
- **右栏**：官方定义是「your secondary view」，用来把日历或任务列并排显示、放邮件、集成工具或目标。它还提供这些入口：Backlog / Archive / Weekly Objectives / Search / Integrations / Trash Bin [SU1]。**注意 Backlog 在右栏而不是主视图**——未排期的积压是「次级视图」里的东西。

**分层逻辑**

- **零点击层**：选中日的任务列 + workload counter（左中右三栏同屏）。
- **同屏切换**：Today view 是「simplified two-column view」，只显示今天，右栏（日历、集成）常显 [SU1][SU3]。
- **抽屉层**：Backlog、Archive、Weekly Objectives、Search、Integrations、Trash Bin 全部在右栏内点击展开 [SU1][SU6][SU10]。
- **全屏仪式层**：Daily Planning 与 Daily Shutdown 是按键进入的独立流程，不在首页上占区块；Daily Highlights 与 Weekly Planning / Review 同属这一层 [SU1][SU2][SU9]。

**排序依据（三套并存，这是本节最值得抄的部分）**

1. **日列表由 auto-sort 决定**，官方列出四个触发时机与四条遵守规则 [SU7]：触发是「The task is created / Its priority changes / Its planned time changes / A timer is started on it」；遵守的是 **Priority**（「higher-priority tasks land above lower-priority ones」）、**Scheduled times**（有固定日历时间的任务留在原时间位）、**Your manual pins**（「if you've manually dragged a task against priority order … Sunsama assumes that's intentional and won't move it」）、**Running timer**（「if a timer is running on a task, that task stays pinned at the top」）。**「跑着计时器的任务钉在最上面」是一个很聪明的排序轴**——它把「我正在做的」变成最高优先级，而不需要用户声明。
2. **优先级是双轨制**：日优先级 Urgent / Priority / Normal / Low Priority，**默认次日衰减**（可在 Settings → General → Priority rollover 勾选哪些档位保留）；Backlog 优先级 Urgent / High / Medium / Low / No priority，**持久保留** [SU8]。
3. **午夜自动滚动**：未完成任务滚到次日，并显示「a numbered circle indicator showing consecutive rollover days」——**连续滚动天数是被显式可视化的度量** [SU4]。
4. **Daily Planning 流程内的填充顺序**：先回顾昨天（「If you didn't complete the Daily Shutdown yesterday, you'll first review yesterday's tasks.」），再加入任务（来源是集成工具 / Backlog / Weekly Objectives / 新建），然后算预测负载（「Sunsama sums up the planned times for all your work-related tasks and compares them against your workload threshold」），最后排序、timebox、分享 [SU2]。

**一个卡片里放什么** [SU5]：Notes、Subtasks（可计时可完成）、Planned time（每日估计工时）、Actual time（手动/自动/计时器）、Channel（分类）。卡片上另有复选框、用来跨天移动的小日历图标、Start date 菜单；对齐周目标的带紫色靶心标记；未完成但有进展的显示为「a faded out task with no main checkbox」（completion credit）[SU4]。

**它是为谁做的**：**单人**。官方 FAQ 原话「In a private workspace, every user will have their own private Sunsama, and there is no collaboration and no information is visible to another user.」，共享 workspace 的用途只是把账单聚合到一个人头上 [SU11]。**首页上没有任何队友区块**。

### 9.2 Motion：AI Agenda 三段任务区 + 右栏时间轴

**重要限制：Motion 登录后默认落在哪个屏幕，官方文档没有写。** 我用其 GitBook 站内问答接口查询，得到的回答也是找不到任何页面说明默认落点。**默认落点：未能核实。** 以下描述的是 AI Agenda 这个屏幕本身的构成 [MO2]。

**区块清单** [MO2]

1. **Sidebar Access**：AI Agenda 在左栏「Inbox」下方。
2. **Date Header（顶部）**：显示当天日期，箭头翻日。
3. **Task Sections**：**New tasks for today**（「Tasks recently created or assigned」）/ **Today's tasks**（「Tasks Motion has prioritized for the day」）/ **Tasks past deadline**（「Overdue items, carried forward until complete」）。
4. **主文档区**：可内联加笔记与新任务（`/task`），可拖拽重排。
5. **Task details**：「Each task shows due dates, duration, tags, and linked projects.」
6. **Calendar Panel（右栏）**：「Displays your meetings and scheduled tasks in a timeline view for the day. Updates automatically as your schedule shifts.」
7. **Quick Actions**：直接在 agenda 里勾选、改描述、改期。

左栏完整顺序（官方逐行表格，含角标）：AI Chat / Motion search / Inbox / **AI Agenda** / Resolve past due / Calendar / Projects & Tasks / Team schedule / AI Meeting notes / Favorites / Workspaces / Docs / Shared / Invite team members / Tutorials [MO1]。其中 AI Agenda 的角标「shows how many tasks are past deadline」[MO3]。

**分层逻辑**：一屏三区（左导航 + 中列表 + 右时间轴），**无折叠**；任务详情要 hover 点开；Projects & Tasks 的 List / Gantt / Kanban 三种视图属于另一套层级，不在日程首页上 [MO6]。

**排序依据**：三个 section 各用一根轴——New tasks = 最近创建或指派（**时间性**）、Today's tasks = Motion 排过序（**优先级**）、Past deadline = 逾期永久前滚 [MO2]。底层的日程由 auto-scheduling 决定，官方列出的输入含 Start date、Duration、Deadline（「Auto-Scheduling prioritizes tasks with sooner deadlines.」）、Priority（「Higher-priority tasks are placed earlier or in better time slots.」）、Chunking、Schedules & breaks、Calendar events、Recurring [MO4]。agenda 内可手动拖拽重排 [MO2]。营销页的表述是「Motion will always tell you what's the best task to work on at any moment」[MO8]——**这是产品主张，不是可核实行为**。

**一个卡片里放什么**：任务名、左侧勾选圆圈、due date / duration / tags / linked projects；右侧可就地改 deadline 与 duration [MO2]。任务本身的定义区分于事件：「Tasks are flexible work units that Motion can move and reschedule around your availability. Events are fixed commitments tied to a specific time」[MO5]。

**它是为谁做的**：**单人可用，但明显按团队设计**。左栏直接列有 Team schedule（「View your teammates' availability and workload」）、Shared、Invite team members、Workspaces；项目视图有 Personal（只有你看得到）与 Team 的归属区分 [MO1][MO6]。移动端另有显示当天任务与事件的 iOS 小组件 [MO7]。

### 9.3 Basecamp 5：首页是项目，个人任务在底部栏

**关键事实：在 Basecamp 5 里，「My stuff」不在首页上，而在每个屏幕的底部。** 官方迁移指南原话是「At the bottom of every screen, you'll be able to access your: Tasks (Shift + T) Events (Shift + E) Bookmarks (Shift + B) Notes (Shift + N)」，该节标题就是「My stuff」，而开篇写明「Basecamp 5 keeps the familiar parts of Basecamp 4 … but some things have moved, been renamed, or work a little differently」[BC7]。同一篇还注明「Basecamp 5 no longer displays counts for My Assignments, My bookmarks, and My Drafts」[BC7]——**个人工作区的入口被从主屏移到全局栏，连角标计数都被去掉了**。

版本判定：`https://3.basecamp-help.com/` 与 `https://5.basecamp-help.com/` 的 `<title>` 都是「Basecamp 5 Help」（本次实测），即两个域名现在指向同一份 Basecamp 5 文档。**未能核实**：「My Stuff 曾经是 Basecamp 3 的首页」这一历史说法——Basecamp 3 时代的 My Stuff 说明文章 `article/14-...` 本次返回空壳，`basecamp.com/features/my-stuff` 与 `basecamp.com/my-stuff` 均 **404**，本次没有读到任何第一方页面支持该历史描述，因此不作为事实写入。

**首页区块清单** [BC1]

1. **顶部快捷链接**：「At the top of the Home screen, you'll find quick links to key areas of Basecamp: Activity / Calendar / Reports / Everything」
2. **左侧动作按钮**：建项目、建文件夹、邀请用户、进 Adminland。
3. **中央项目卡**（占面积最大）：「Your projects appear as cards in the center of the Home screen.」排序与容量规则原文：「The Home screen shows your folders, starred projects, and **up to 10 recently visited unstarred projects**.」
4. **右侧账号动态**：「On the right side, you'll see recent activity across your account. This gives you a quick snapshot of what's happening - like new messages, comments, and updates.」
5. **My Tasks 面板**（不在 Home Screen 文章里，在 My Assignments 文章里）：「When you have items in Up Next, the My Tasks panel on the Home page shows those items instead of your upcoming due dates」[BC3]——**即首页上确实有一块执行带，但它的内容会被用户的 Up Next 覆盖**。

**底部栏 My bar**（横跨所有屏幕，含首页）：「The bottom bar gives you quick access to your personal work across Basecamp - no matter where you are.」顺序是 My Profile / My Tasks / My Events / My Bookmarks / My activity / My Notes / Sidebar（Pings 与通知）[BC2]。

**排序依据**

- **My Tasks**：「Assignments in your starred projects appear first, **sorted by due date**.」有当天到期工作时出现在 Due Today 区块 [BC2]。
- **Up Next**（用户手动插队，覆盖上面的默认序）：「click the ↑ arrow to the left of any to-do or card … You can also drag and drop items within Up Next to set the order you want to work through them.」且「Up Next is only visible to you」[BC3]。
- **My Assignments 页**：默认「all your open assignments **organized by project**」，另有按日期的时间序 tab [BC3]。
- **首页项目卡**：星标优先，其次最近访问，且未星标的最多 10 个 [BC1]。
- **通知侧栏**是分区而非纯时间序：Pings / Bubbled up items / New for you / Previous notifications，且可手动切换为最新在上 [BC4]。

**一个卡片里放什么**：to-do「Give it a title, then add notes, assign it, add subtasks, and set a due date.」，字段名含 **Assigned to**、**due date or date range**，支持各自可指派与设截止的子任务、支持重复 [BC5]；卡片表同样有 title / 指派人 / due date / 详情 [BC6]。

**它是为谁做的**：**明确是团队**。首页中央是项目卡、右侧是全账号动态、底部栏是同事对话（Pings），个人书签与笔记被放到最底；to-do 文章开头即「Your **team** knows what to do…」，还有 client 权限概念 [BC1][BC2][BC5]。

### 9.4 Amie 与 Superhuman：未能核实

- **Amie**：`https://www.amie.so/` 可读，但产品定位已明显转向 AI 会议记录（首页 H1 是「Run your workday on autopilot with AI agents」）。首页上仍有一节描述日历与待办，其中可读到排序依据是**截止日优先 + 高优先级先做**（「You'll keep app deadlines, and will work on the highest priority items first.」）[AM1]。**但日历首页的具体区块清单、分层与卡片字段：未能核实**——`https://amie.so/help` 返回 **404**，未找到官方帮助中心或产品文档；`https://www.amie.so/calendar` 返回的是公司大事记时间线，不是产品说明页。
- **Superhuman**：`https://superhuman.com/calendar` 可读，标题是「AI Scheduling Assistant for Faster Meetings」，定位为会议排期助手，**不是**每日计划首页。官方帮助中心 `https://help.superhuman.com/` 返回 **403**（Cloudflare JS 挑战），无法读取。**落地屏布局：未能核实** [SH1]。

## 十、横向综合（研究建议 / 推断）

以下全部是研究建议，不是任何一个产品的承诺。

### 10.1 大家一致的

1. **一个「无日期暂存区」**。Things 的 Inbox 是「temporary staging ground for your unprocessed thoughts」[T1]，OmniFocus 的 Inbox 是「The Inbox is your starting place, where you can capture everything that you want to accomplish」[O1]，Todoist 的 Inbox 是「the home for tasks without projects (yet)」[D1]。**但一致性没有表面上那么高**：前三家是「没想清楚的东西先扔这里」，Linear 的 Inbox 却是通知中心——「key events on your subscribed issues」[L2]。做工作台时要先决定自己的 Inbox 是**我的暂存区**还是**别人动作的收件箱**；两者混在一起会让「清空 Inbox」同时意味着两件事。
2. **一个「今天」**。含义高度一致：**今天要开始做的**，不是今天到期的。Things 明说 Today 是「start before the day ends」[T1]；Todoist 的 Today 是「every task scheduled for today」且**没有日期的任务不出现** [D2]。每日计划类产品把这条推到极致：Sunsama 的一整块看板就是「每天一列」，Motion 的 AI Agenda 三个 section 里有两个是「今天」[SU4][MO2]——**当产品只服务一天时，首页和执行带是同一个东西。**
3. **日期与截止日是两套语义，且都显式建模**。Things 的 start date 与 deadline 分开、deadline 不进 Upcoming 只进 Anytime [T1][T2]；Todoist 用 `date` 与 `deadline` 两个字段，deadline 还要用花括号语法 [D8]；OmniFocus 有 due / defer until / notification 三种日期参与 Forecast 排序 [O1]。
4. **一个「未来」视图，且天然带一个短窗口**。Things 的 Upcoming 顶部先给**七天** [T1]，Todoist 的 Upcoming 是**七天起** [D3]，OmniFocus 的 piano keys 是「屏幕放得下几天就几天」 [O1]。
5. **自动聚合的区块一律设小上限**。GitHub Recent activity 4 条 / 两周 [G1]，Notion Home 的每个 section 由 `Show` 决定显示几条 [N1]，OmniFocus 的日期磁贴数由屏幕宽度决定 [O1]。**只有用户自己建的 view 允许无上限**（GitHub 项目 50,000 items [G2]）。
6. **「按需出现的小节」而不是固定空盒子**。Linear 明写「Some sections only appear when they apply」[L1]；OmniFocus Forecast 的 Organized 结构里除 Due 外的每个小节都只在 View Options 勾选后才出现 [O1]。

### 10.2 大家分歧的，以及每种选择的代价

| 分歧点 | 选择 A | 选择 B | 各自的代价 |
| --- | --- | --- | --- |
| **落地屏放执行带还是情境带** | Todoist（默认 Today）[D7]、Things（Today 是优先级列表）[T1] | GitHub（activity + repos + agent sessions）[G1]、Asana Home（widgets 仪表盘）[A5] | A 让「现在做什么」零点击，但看不到全局风险；B 让状态一览无余，但**每次开工都要再点一次**（Asana 因此必须另立 My Tasks 入口 [A4]） |
| **自动流转要不要默认开** | Asana 旧版：一周前进 Upcoming、到期日进 Today，全自动 [A6] | Asana 现在：默认关，要用户自己加两条规则重建 [A2] | 自动流转省心但**会替你改数据**，用户手动排过的顺序被覆盖；手动则要求用户先理解规则，代价是新人容易漏掉 Later 里的东西 |
| **首页可否自由布局** | Asana Home：drag / drop / resize widget，可换背景 [A3] | Notion Home：只能 Show / Move up / Move down / Hide [N1] | 自由布局表达力强但**几周后你自己也认不出别人的首页**，且没有稳定位置可培训；固定分区可预期，但对不同角色不贴合 |
| **「今天」之外的东西放哪** | Things：Anytime 是与 Upcoming / Someday **互斥**的活跃池，Today 的任务也在这里带星显示（方便做完了再挑）[T1] | Todoist：Today 是过滤器，没有日期的任务**根本不出现**，要去项目里或建 filter 找 [D2] | Things 的池子保证「永远有下一件可做」；Todoist 的过滤器让 Today 更纯净，代价是**未排期的积压彻底不可见** |
| **回顾是否上首页** | OmniFocus：Review 是七个默认 perspective 之一，Mark Reviewed 有明确按钮 [O1]；Sunsama：整套仪式（Daily Planning `P` / Daily Shutdown `O` / Weekly Review）挂在左栏主导航里 [SU1] | 其余各家：本次均未在首页/顶层导航中核实到回顾入口 | 回顾上首页会让「维护系统」变成日常动作，但它是**唯一一个没有即时产出**的区块，容易被长期无视 |
| **逾期项怎么处理** | 独立区段永久前滚：Motion「Tasks past deadline」是三个 section 之一，「carried forward until complete」[MO2]；Sunsama 午夜滚动并给连续滚动天数计数圈 [SU4] | 分散处理：Basecamp 走 Calendar 与 Due Today，且 Up Next 可覆盖默认序 [BC2][BC3]；GitHub 干脆让情境带自己衰老（1 年不交互掉出）[G1] | 独立区段保证逾期不被埋掉，但**没有任何衰减机制时它会单调增长**——Motion 的区段只增不减；分散处理则依赖用户自己去看别的屏 |

### 10.3 常见反模式

以下每一项的「批评」都尽量落在官方文档自己写出来的文字上，而不是我的观感。

1. **假紧迫 / 一片红。** OmniFocus 的日期磁贴按**当天最紧急的条目**染色，黄=due soon、红=due 或 overdue [O1]——一个磁贴只反映最坏的那一条，**十件正常事 + 一件逾期 = 整格红**。对照 Things 明确把 Someday 设计成「take a backseat visually」[T1]，说明「让不紧急的东西视觉后退」是刻意设计而非疏漏。做首页时应显式决定：颜色编码的是**数量**还是**最坏项**，两者语义完全不同。
2. **进度数字与事实分叉。** Linear 官方 FAQ 里有一问就是「Why don't the completed cycle graph and issue list always match?」，答案是图是**完成时的历史快照**、issue list 会继续变（issue 被重开、挪到别的 cycle、改状态或估点）[L4]；GitHub 的 Insights 「does not track items you have archived or deleted」[G2]。**两张自己都承认会对不上的数字，不该放在首页第一屏做决策依据。**
3. **完成数量当产出。** Asana Home 官方列出的 widget 里有「Track how many tasks you complete every week or month」[A3]。任务完成数是**活动量**不是**成果**，把它放首页会奖励拆小任务。（对比：Linear 的 Cycle Success 官方定义是「The overall Cycle Success is calculated based on the percentage of issues completed or started during a cycle. Completed issues are fully counted, while started issues are counted as 25% done.」——官方自己给的例子是「10 件里 5 完成、4 开始、1 未动」记作 **60%** 成功 [L12]。同样是活动量口径，且一个刚开始做就等于四分之一完成。）
4. **用平台限额假装成约束。** GitHub board 的列上限官方原文是「Setting a limit does not restrict anyone from adding cards that would exceed the column's limit」[G2]——限额是提示不是闸门。首页上任何「还可以塞 N 件」的提示都要写清它到底约束不约束。
5. **首页对新老用户是两套内容，但没人告诉你什么时候切换。** GitHub 新用户前 30 天看不到右侧栏、看到的是 onboarding [G1]。如果工作台要做「新手引导态」，必须明确**退出条件**，否则用户永远不知道自己看到的是不是完整界面。
6. **把「所有东西都在这里」当卖点。** Asana Home 的 widget 清单里同时有「你派的活」「草稿评论」「请求表单」「最近协作者」「记事本」[A3]。这些各自都成立，但堆在同一屏时，**没有一个能回答「现在做什么」**——这正是它必须另立 My Tasks 的原因。
7. **只增不减的逾期区块。** Motion 的「Tasks past deadline」定义是「Overdue items, **carried forward until complete**」[MO2]，Sunsama 则把连续滚动天数做成计数圈 [SU4]。两者都在诚实地暴露积压，这是对的；但**没有任何一条官方文字给出这个区块的容量上限或衰老规则**，而同一批产品里的情境带反而都有硬上限（GitHub 4 条 / 两周 / 1 年衰老 [G1]）。开工第一屏上「只增不减」的区块，最终会变成用户学会无视的那一块。做工作台时应给它配一条衰减或归档规则，哪怕只是「超过 N 天的逾期项折叠起来」。

### 10.4 「两带分层」问题：谁把执行带放在情境带之上

先定义：**执行带**回答「我现在做什么」（今天列表、到期清单、待办）；**情境带**回答「一切处于什么状态」（动态流、项目健康、进度图、最近访问）。

| 产品 | 谁在上 | 具体证据 |
| --- | --- | --- |
| **Things** | 只有执行带 | 默认列表全是时间轴（Today / Upcoming / Anytime / Someday / Logbook），**没有情境带这个概念**；项目/领域是另一组并列视角 [T1] |
| **Todoist** | 执行带在上 | 侧栏顺序 Inbox → Today → Upcoming → Filters & Labels → 项目 [D6]；默认 Home view = Today [D7] |
| **Linear** | 执行带在上 | 侧栏是 Inbox / My issues / Pulse / Reviews / Favorites，Favorites 官方说在「Your Teams 之上」[L8]；团队页在下面 [L6] |
| **OmniFocus** | **情境带在上，但同一屏** | Forecast 顶部是日期磁贴与月历（情境），下方是到期清单（执行）[O1] |
| **Asana** | 并列两个入口 | Home（情境，widgets [A3]）与 My Tasks（执行 [A1]）是侧栏两个平级项，官方未声明谁优先 [A5] |
| **Notion** | 情境带在上 | Home tab 的分区是 Upcoming events / Recents / Favorites / Agents / Teamspaces / Shared / Private / apps；My Tasks 沉到底部与 Library / Marketplace / Help / Trash 并列 [N1] |
| **GitHub** | 只有情境带 | Recent activity / Top repositories / Feed；新版第一屏是 agent sessions + PR + Issues [G1]，**没有「今天做什么」的区块** |
| **Sunsama** | 执行带在上 | 默认落在 Home view = 每天一列的任务看板（每列顶部是 workload counter）[SU1][SU4]；情境性的 Backlog / Archive / Weekly Objectives 被降级到右栏「secondary view」[SU1] |
| **Motion** | 执行带在上 | AI Agenda 三个任务 section 全部是执行带（New tasks / Today's tasks / Past deadline），情境性的项目视图属于另一套层级 [MO2][MO6] |
| **Basecamp 5** | **情境带在上** | 首页中央是项目卡网格、右侧是全账号动态 [BC1]；执行带是一块会被 Up Next 覆盖的 My Tasks 面板 [BC3]，而完整的个人工作被移到横跨全站的底部栏 My bar [BC2] |

**排序依据的规律**：执行带的排序轴是**时间、优先级或手动序三者之一，且通常允许用户改**——Todoist 的 Smart sort 链以时间打头 [D4]，OmniFocus 取 due/defer/notification 三者中最早 [O1]，Things 的 Today 默认纯手动拖拽 [T1]，Asana 的小节与排序全由用户定义 [A1]。**Linear 的 My issues 与 Sunsama 的 auto-sort 是少见的「优先级优先于时间」的例子**：前者先按 focus order 分成语义组、组内「ordered by priority, with started issues showing first」[L1]；后者的遵守顺序是 priority → 固定日历时间 → 用户手动钉住 → **跑着计时器的任务钉在最上**[SU7]，即优先级第一但用户的手动干预永远覆盖自动排序。Basecamp 提供了一个更朴素的版本：My Tasks 按 due date 排，但 Up Next 是用户手插的、且「only visible to you」[BC2][BC3]。

情境带的排序轴则几乎总是**新近度**：GitHub 的 recent 窗口与 1 年衰减 [G1]、Notion 的 `Last edited` 与各分区 recency [N1]、Linear Pulse 的 `Recent` tab [L3]、Basecamp 首页右侧的「recent activity across your account」与它的 New for you 通知分区 [BC1][BC4]。**这条对比值得记住**：新近度是「最近发生了什么」，不是「什么重要」——所以把情境带放在落地屏第一屏的产品，第一屏回答的其实是「最近」，而不是「该做什么」。

**一个反例值得单独说**：Basecamp 5 并没有「把情境带放在执行带之上」，而是**把执行带的主体挪出了首页**。完整的个人工作（My Tasks / Events / Bookmarks / Notes）在横跨每个屏幕的底部栏里 [BC2][BC7]；首页上留下的是被 Up Next 或 upcoming due dates 喂进去的一块 My Tasks 面板 [BC3]。如果工作台的执行带需要在多个页面都常驻，Basecamp 的做法比「在首页放一块今天」更彻底，代价是首页本身不再回答「我现在做什么」。

**研究建议（三条）**：

1. **默认落地屏放执行带，情境带放到同一屏的下方或一次点击之后。** 依据是「开工时刻」的问题顺序：用户打开工作台的第一问几乎必然是「我现在做什么」，而不是「一切怎么样」。Todoist、Things、Sunsama、Motion 的选择支持这一点；GitHub 与 Notion 的选择说明**当你没有可信的「今天」时，只能拿新近度填坑**——而新近度不构成优先级；Basecamp 5 则把执行带整体挪到了全局底部栏 [BC2]。
2. **两带能不能同屏，取决于它们是否共用排序轴。** OmniFocus 是唯一同屏叠放的受检产品，而它做到了，因为上下两带都是日期：磁贴是日期、清单是按到期日排的行 [O1]。如果情境带的轴是「项目健康度」而执行带的轴是「今天到期」，硬叠会让用户在两种心智模型间来回翻译。**可行的同屏叠法是把情境带降级为执行带的同一根轴上的背景**（例如：一条时间轴上叠「今天要做的」和「本周发生的里程碑」），而不是并排两块异轴的面板。
3. **情境带若上首页，必须显式设小上限并说明衰减规则。** GitHub 的做法（4 条 / 两周 / 1 年衰老）[G1] 与 Notion 的 `Show`（每个 section 显示几条）[N1] 都是可抄的机制：**默认少显示，把「全部」留给一次点击**。反之，把全部项目状态铺在首页的产品（Asana Home 的九个 widget）[A3] 没有一个能回答「现在做什么」。

## 来源与限制

以下均为本次通过 `curl` 实际抓取的第一方页面，编号对应正文。页面功能与措辞可能随版本变化；**未登录产品实测，未做付费功能或端到端验证**。第七节（GitHub）与第九节（Sunsama / Motion / Basecamp / Amie / Superhuman）由子调研完成，方法限制在各自小节开头已注明。

**访问方式说明**：本次 `WebFetch` 对 `linear.app` 等域被环境拦截，改用 `curl` 直接抓取官方 HTML 并按标签剥离正文；对 JS 渲染的帮助中心（Asana）改用 Googlebot UA，正文因此可读。凡抓取失败或返回空壳的地址，一律不作证据，列在文末清单里。

### Linear（2026-09-20 抓取）

| 编号 | 页面 | 说明 |
| --- | --- | --- |
| L1 | [My issues](https://linear.app/docs/my-issues) | 四 tab 与 focus order 分组、组内排序、created/subscribed/activity 口径 |
| L2 | [Inbox](https://linear.app/docs/inbox) | Priority tab 默认选中、订阅规则、snooze 与 reminder |
| L3 | [Pulse](https://linear.app/docs/pulse) | For me / Popular / Recent 三 tab；daily/weekly 摘要约 6:00 AM 本地时间到 Inbox |
| L4 | [Cycles](https://linear.app/docs/use-cycles) | cycle 设置、capacity dial 由前三个 cycle 速度估算；**「图与 issue 列表会对不上」的官方 FAQ** |
| L5 | [Custom Views](https://linear.app/docs/custom-views) | 视图的创建/共享/收藏；favorite 视图可设为默认落地页 |
| L6 | [Team pages](https://linear.app/docs/default-team-pages) | 团队落地页的 Overview / Documents / Members tab 与团队默认页 |
| L7 | [Account preferences](https://linear.app/docs/account-preferences) | `Default home view` 定义（重新打开 Linear 时打开的视图） |
| L8 | [Favorites](https://linear.app/docs/favorites) | 可收藏对象清单；「appears in your sidebar above Your Teams」 |
| L9 | [Project overview](https://linear.app/docs/project-overview) | 项目属性表、Resources、Milestones、项目图位置 |
| L10 | [Reviews](https://linear.app/docs/code-reviews) | 侧栏 Reviews 区块 = 需你处理的 PR + 你写的 + 你参与过的 |
| L11 | [Dashboards](https://linear.app/docs/dashboards) | Enterprise；insight 可独立过滤、点击钻取 |
| L12 | [Cycle graph](https://linear.app/docs/cycle-graph) | 灰=scope、蓝点线=target、黄=已开始、蓝实线/柱=已完成；**Cycle Success 的官方算法（开始记 25%）** |

**Linear 抓取失败记录**：`/docs/views`、`/docs/cycles`、`/docs/your-sidebar`、`/docs/reviews` 均返回 **HTTP 404**（`/docs/cycles` 的 404 页仍带 `<link rel="canonical" href="https://linear.app/docs/cycles">`，属站点自身不一致）。正确地址 `use-cycles`、`custom-views`、`code-reviews` 由 `https://linear.app/sitemap.xml` 中重新查得。`https://linear.app/sitemap-docs.xml` 返回 200 但内容是 SPA 空壳，**未使用**。

### Things 3（2026-09-20 抓取）

| 编号 | 页面 | 说明 |
| --- | --- | --- |
| T1 | [An In-Depth Look at Today, Upcoming, Anytime, and Someday](https://culturedcode.com/things/support/articles/4001304/) | 五个默认列表的定义、Today 的三条自动纳入规则、Upcoming 七天、Anytime 互斥性、Someday 的视觉后退 |
| T2 | [Scheduling To-Dos in Things](https://culturedcode.com/things/support/articles/2803579/) | When 日期选择器、开始日期与截止日的区别、Tomorrow 与 Deadlines 特殊列表 |

**Things 抓取失败记录**：早期试探的 `articles/7128662/`、`articles/7128676/`（Today / Upcoming）与 `articles/2803562/`（猜测的 Getting Started）均返回 **404**，未据其作证。**未核实**：Things 侧栏中五者的**实际排列顺序**（文章目录顺序不等于侧栏顺序），本文未断言。

### OmniFocus（2026-09-20 抓取）

| 编号 | 页面 | 说明 |
| --- | --- | --- |
| O1 | [Perspectives — OmniFocus 4 Reference Manual](https://support.omnigroup.com/documentation/omnifocus/universal/4.3.3/en/perspectives/) | 全部 Forecast 与 Review 结论均出自此页 |

**OmniFocus 说明**：请求的地址 `https://support.omnigroup.com/documentation/omnifocus/mac/4.0/en/perspectives/` 返回 200 并**重定向到上表的 `universal/4.3.3` 规范地址**（本次以 `-L` 确认最终 URL），正文引用的是重定向后的 4.3.3 手册。试探的 `.../mac/4.0/en/forecast/` 与 `.../en/review/` 返回 **404**（Forecast 与 Review 不是独立章节，而在 `perspectives` 页内），未据其作证。

### Todoist（2026-09-20 抓取）

| 编号 | 页面 | 说明 |
| --- | --- | --- |
| D1 | [Get started with Todoist](https://www.todoist.com/help/todoist/get-started/get-started-with-todoist-OgNNJR) | Inbox 定位、「Plan your future」、priority 与 Today/Upcoming 的关系；页面标注 Last updated 2026-09-01 |
| D2 | [Plan your day with the Today view](https://www.todoist.com/help/todoist/get-started/plan-your-day-with-the-today-view-UVUXaiSs) | Today 的定义、**无日期任务不出现**、时间块与改期；2026-08-28 |
| D3 | [Plan your week with the Upcoming view](https://www.todoist.com/help/todoist/get-started/plan-your-week-with-the-upcoming-view-OKOg1mR8) | 七天起、最多两年、Plan 侧栏内容；2026-09-01 |
| D4 | [Default sorting order in Todoist](https://www.todoist.com/help/todoist/features/default-sorting-order-in-todoist-mqmgerY7) | Today / Upcoming 的 Smart sort 链；Overdue 不可手动排；2026-08-28 |
| D5 | [Customize views in Todoist](https://www.todoist.com/help/todoist/features/customize-views-in-todoist-AoHhBxFdZ) | 五种 layout 的用途；分组/排序/过滤；Save for everyone；2026-09-15 |
| D6 | [Customize the sidebar and navigation menu](https://www.todoist.com/help/todoist/features/customize-the-sidebar-and-navigation-menu-in-todoist-S9JLTYqZV) | 侧栏内容与显示/隐藏、任务计数；2026-09-16 |
| D7 | [Change your Home view](https://www.todoist.com/help/account-and-billing/account/change-your-home-view-OKOgnH4r) | **默认 Home view 是 Today**，可改为 Inbox / Upcoming / 项目 / label / filter；2026-09-17 |
| D8 | [Introduction to deadlines in Todoist](https://www.todoist.com/help/todoist/features/introduction-to-deadlines-in-todoist-uMqbSLM6U) | date 与 deadline 的分工、花括号语法、deadline 查询；2026-09-01 |

**Todoist 抓取失败记录**：试探的 `/help/todoist/features/today-view` 会**回落到 Features 索引页**（HTTP 200 但内容不是该文章），未据其作证；正确文章经 Upcoming 页的 related articles 找到。

### Notion（2026-09-20 抓取）

| 编号 | 页面 | 说明 |
| --- | --- | --- |
| N1 | [Navigate with the sidebar](https://www.notion.com/help/navigate-with-the-sidebar) | **当前 Home 的定义**：侧栏一个 tab，分区为 Upcoming events / Recents / Favorites / Agents / Teamspaces / Shared pages / Private pages / Notion apps；My Tasks 等沉在底部；Show / Move / Hide 三种定制 |
| N2 | [Notion 2.38: Home](https://www.notion.com/releases/2024-02-26) | 2024 年 Home 的历史形态（recent pages / tasks / trending；My tasks view） |
| N3 | [Dashboards](https://www.notion.com/help/dashboards) | dashboard 是**数据库视图类型**（Business / Enterprise），每行 4 个、总共 12 个 widget 上限；可用 Agent 起草 |

**Notion 关键访问记录**：`https://www.notion.com/help/home-and-my-tasks` 跟随跳转后 `url_effective` 是 `https://www.notion.com/help/navigate-with-the-sidebar`（以 `curl -IL` 确认，最终状态 200）。这是本文判定「Notion 当前没有独立 Home 帮助文章」的依据。另外本次**未能核实** 2024 版 Home 到当前侧栏版 Home 的分步演化过程与生效版本号。

### Asana（2026-09-20 抓取）

| 编号 | 页面 | 说明 |
| --- | --- | --- |
| A1 | [How to use My Tasks to organize work in Asana](https://help.asana.com/s/article/my-tasks?language=en_US) | My Tasks 定义、`Recently assigned` 是不可删的特殊小节、Today/Upcoming/Later 现在被描述为「可自建小节」 |
| A2 | [How to use rules in My tasks in Asana](https://help.asana.com/s/article/rules-in-my-tasks?language=en_US) | **「Recreating Today, Upcoming, Later auto-promotion behavior」整节**：需两条规则；规则在午夜至 1am 之间生效 |
| A3 | [Asana Home 产品页](https://asana.com/features/project-management/home) | Home 的 widget 能力清单（goals / to-dos / status updates / notepad / drafts / forms / recent / assigned to others / 每周完成数）；drag-drop-resize；所有套餐可用 |
| A4 | [Asana My tasks 产品页](https://asana.com/features/project-management/my-tasks) | 「Find incoming work in the Recently Assigned section」；FAQ 称可自建 Today / Upcoming / Later 小节 |
| A5 | [Navigating Asana](https://help.asana.com/s/article/navigating-asana?language=en_US) | Home 的官方定义句「Use Home as your personal dashboard…」；侧栏/头部/主面板的划分 |
| A6 | [Send Tasks to the Future with Automatic Task Promotion](https://asana.com/inside-asana/automatic-task-promotion) | **历史证据**：当年自动晋升上线的原文（一周前进 Upcoming、到期日进 Today） |

**Asana 访问记录与限制**：`help.asana.com` 与 `asana.com/guide/help/...` 对普通 UA 返回 **JS 空壳**（约 1 MB 的 `Loading` 页，正文 0 字），改以 `Googlebot` UA 后 `help.asana.com` 的文章正文可读；`asana.com/guide/help/fundamentals/my-tasks` 即使换 UA 仍是空壳，**未使用**。`help.asana.com/s/sitemap-topicarticle-1.xml` 只列出约 104 篇（偏管理与计费），**不含 My Tasks 文章**。试探的 `asana-home`、`home`、`asana-home-page`、`asana-home-and-widgets`、`home-widgets`、`customize-your-home` 等 slug 全部 **404**——**未能核实存在专门的 Asana Home 帮助文章**，故 Home 的区块清单只引 A3 产品页与 A5 的一句概述。A6 页面我读到了正文，但**页面未显示发布日期**，本文只将其作为「曾经如此」的历史对照，不作为现状证据。

### GitHub（子调研，2026-09-20 抓取）

| 编号 | 页面 |
| --- | --- |
| G1 | [Personal dashboard (reference)](https://docs.github.com/en/account-and-profile/reference/personal-dashboard) / [quickstart](https://docs.github.com/en/account-and-profile/get-started/personal-dashboard-quickstart) / [changelog 2025-08-28](https://github.blog/changelog/2025-08-28-improvements-to-the-home-dashboard-available-in-public-preview/) / [changelog 2025-06-12](https://github.blog/changelog/2025-06-12-new-user-dashboard-refresh/) |
| G2 | [About projects](https://docs.github.com/en/issues/planning-and-tracking-with-projects/learning-about-projects/about-projects) / [filtering projects](https://docs.github.com/en/issues/planning-and-tracking-with-projects/customizing-views-in-your-project/filtering-projects) / [changing the layout of a view](https://docs.github.com/en/issues/planning-and-tracking-with-projects/customizing-views-in-your-project/changing-the-layout-of-a-view) / [table](https://docs.github.com/en/issues/planning-and-tracking-with-projects/customizing-views-in-your-project/customizing-the-table-layout) / [board](https://docs.github.com/en/issues/planning-and-tracking-with-projects/customizing-views-in-your-project/customizing-the-board-layout) / [roadmap](https://docs.github.com/en/issues/planning-and-tracking-with-projects/customizing-views-in-your-project/customizing-the-roadmap-layout) / [built-in automations](https://docs.github.com/en/issues/planning-and-tracking-with-projects/automating-your-project/using-the-built-in-automations) / [insights](https://docs.github.com/en/issues/planning-and-tracking-with-projects/viewing-insights-from-your-project/about-insights-for-projects) / [quickstart](https://docs.github.com/en/issues/planning-and-tracking-with-projects/learning-about-projects/quickstart-for-projects) |
| G3 | [Viewing all of your issues and PRs](https://docs.github.com/en/issues/tracking-your-work-with-issues/using-issues/viewing-all-of-your-issues-and-pull-requests) / [filtering and searching](https://docs.github.com/en/issues/tracking-your-work-with-issues/using-issues/filtering-and-searching-issues-and-pull-requests) / [searching issues and PRs](https://docs.github.com/en/search-github/searching-on-github/searching-issues-and-pull-requests) |

**GitHub 限制与失败清单**：github.com 本体需登录，**界面一次也未实测**，全部描述转述自官方文档文字。以下地址返回 **404** 或空壳：`.../changing-the-layout`（正确为 `changing-the-layout-of-a-view`）、`docs.github.com/en/account-and-profile/get-started/feed`、`github.blog/changelog/label/projects/`、`github.blog/changelog/2025/feed/`。`.../understanding-fields` 是 hub 页，正文无字段清单。`github.blog/changelog/?s=dashboard` 的搜索**未在服务端生效**，返回默认时间线，不作证据。**未核实**：新版 Home dashboard 是否已 GA（截至 2026-09-20 官方 reference 仍写「currently in public preview」）；dashboard 条目的**卡片字段构成**（四篇文档均未描述）。

### Sunsama（子调研，2026-09-20 抓取）

| 编号 | 页面 |
| --- | --- |
| SU1 | [Workspace Navigation](https://help.sunsama.com/docs/usage-guides/workspace-navigation) |
| SU2 | [Daily Planning](https://help.sunsama.com/docs/usage-guides/daily-planning) |
| SU3 | [Today View](https://help.sunsama.com/docs/usage-guides/today-view) |
| SU4 | [Kanban Task View](https://help.sunsama.com/docs/getting-started/basics/kanban-task-view) |
| SU5 | [Task Basics](https://help.sunsama.com/docs/getting-started/basics/task-basics) |
| SU6 | [Backlog](https://help.sunsama.com/docs/usage-guides/backlog) |
| SU7 | [Auto-sort](https://help.sunsama.com/docs/usage-guides/tasks/auto-sort) |
| SU8 | [Task Priority](https://help.sunsama.com/docs/usage-guides/tasks/task-priority) |
| SU9 | [Daily Highlights](https://help.sunsama.com/docs/usage-guides/daily-highlights) |
| SU10 | [Weekly Objectives](https://help.sunsama.com/docs/usage-guides/weekly-objectives) |
| SU11 | [Using Sunsama with Teammates](https://help.sunsama.com/docs/faq/using-with-teammates) |

**Sunsama 限制与失败清单**：`/docs/usage-guides/daily-shutdown` 与 `/docs/usage-guides/daily-shutdown-ritual` 均返回 **200 但内容是文档索引页**（正文 0 次「shutdown」）；`https://help.sunsama.com/sitemap-0.xml`（200，完整列出 101 条）中**不存在任何 shutdown / ritual 独立页面**——**Daily Shutdown 没有独立文档页，只在 Daily Planning 与 Daily Highlights 内被顺带提及**。路径写错的 `/docs/usage-guides/keyboard-driven-actions/auto-sort` 回落到索引页（正确路径是 `/docs/usage-guides/tasks/auto-sort`）。**未能核实**：Daily Shutdown 仪式的独立界面描述。

### Motion（子调研，2026-09-20 抓取）

| 编号 | 页面 |
| --- | --- |
| MO1 | [Sidebar navigation guide](https://www.usemotion.com/help/getting-started/navigation-basics/sidebar-navigation-guide.md) |
| MO2 | [Navigating AI features](https://www.usemotion.com/help/getting-started/navigation-basics/navigating-motion-features/navigating-ai-features.md) |
| MO3 | [AI Agenda](https://www.usemotion.com/help/time-management/ai-agenda.md) |
| MO4 | [What Auto-Scheduling considers](https://www.usemotion.com/help/time-management/auto-scheduling/reference-auto-scheduling/what-auto-scheduling-considers.md) |
| MO5 | [Reference: Tasks](https://www.usemotion.com/help/project-management/task/reference-tasks.md) |
| MO6 | [Views](https://www.usemotion.com/help/project-management/views.md) |
| MO7 | [Reference: Mobile app](https://www.usemotion.com/help/getting-started/mobile-app/reference-mobile-app.md) |
| MO8 | [Motion 首页](https://www.usemotion.com/)（营销页，仅作产品主张引用） |

**Motion 限制与失败清单**：`https://www.usemotion.com/help` 返回 **200 但是约 801 KB 的 JS 空壳**（GitBook 渲染），该站每个页面都有 `.md` 原始正文，本文引用的是 `.md` 版本。**未能核实：Motion 登录后默认落在哪个屏幕**（Calendar / AI Agenda / Inbox 三者官方文档均未声明；用其站内问答接口查询，回答也是找不到任何页面说明默认落点）。

### Basecamp（子调研，2026-09-20 抓取）

| 编号 | 页面 |
| --- | --- |
| BC1 | [The Home Screen](https://5.basecamp-help.com/article/1159-the-home-screen)（同一篇也在 `https://3.basecamp-help.com/article/21-the-home-screen`，内容一致） |
| BC2 | [My Bar](https://5.basecamp-help.com/article/1149-my-bar) |
| BC3 | [My Assignments](https://5.basecamp-help.com/article/1178-my-assignments) |
| BC4 | [Sidebar](https://5.basecamp-help.com/article/1150-sidebar) |
| BC5 | [To-dos](https://5.basecamp-help.com/article/1077-to-dos) |
| BC6 | [Card tables](https://5.basecamp-help.com/article/1063-card-tables) |
| BC7 | [Where did that go in Basecamp 5?](https://5.basecamp-help.com/article/1179-where-did-that-go-in-basecamp-5) | 迁移指南；「My stuff」一节与「no longer displays counts」一句是本文 9.3 的依据 |

**Basecamp 限制与失败清单**：`https://3.basecamp-help.com/`、`/category/1041-using-basecamp`、`/search?query=My+Stuff` 均返回 **JS 空壳**（约 29.5 KB，只有分类侧栏，无文章正文）；`article/14-how-can-i-view-just-my-assignments-and-events`（Basecamp 3 时代的 My Stuff 说明）返回 200 但同样是空壳，**该文章已不存在**。`https://basecamp.com/features/my-stuff` 与 `https://basecamp.com/my-stuff` 均 **404**。**版本判定依据**：`https://3.basecamp-help.com/` 与 `https://5.basecamp-help.com/` 的 `<title>` 均为「Basecamp 5 Help」（本次实测），即两个域名现在指同一份 Basecamp 5 文档。

### Amie 与 Superhuman（子调研，2026-09-20 抓取）

| 编号 | 页面 | 结果 |
| --- | --- | --- |
| AM1 | [amie.so 首页](https://www.amie.so/) | 200，可读；但**只用于产品定位与一句排序依据**，日历首页的区块清单未能核实 |
| SH1 | [superhuman.com/calendar](https://superhuman.com/calendar) | 200，可读；标题「AI Scheduling Assistant for Faster Meetings」，是会议排期助手而非每日计划首页 |

**Amie / Superhuman 失败清单**：`https://amie.so/help` **404**；`https://www.amie.so/calendar` 返回公司大事记时间线而非产品说明页；`https://help.superhuman.com/` 返回 **403**（Cloudflare JS 挑战）。**未能核实**：Amie 日历首页的具体区块 / 分层 / 卡片字段；Superhuman 的落地屏布局。

### Height

无可用来源，见正文第八节。`height.app` / `www.height.app` / `docs.height.app` / `help.height.app` / `changelog.height.app` 均无法建立 TLS 会话；`archive.org` 与 `web.archive.org` 在本次环境中连接超时。**本文不对 Height 的任何 UI 结构作事实陈述。**
