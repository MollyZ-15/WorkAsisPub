# Taskbook：重复行动与目标分解

访问日期：2026-09-10。通过 webfetch 查阅官方原文；仅采用下列三篇可核实来源。已检查 `docs/`：现有文档使用 Markdown 标题与分节，无独立 research 目录，按本次要求新增此路径。未修改应用或原型。

## 已核实的产品事实

| 主题 | 官方事实 | 来源与定位 |
| --- | --- | --- |
| Todoist：重复规则与未来次数 | 完成重复任务后，任务自动移至下一日期。未来次数默认隐藏；项目采用日历布局并开启 `Future occurrences` 后可显示。自定义重复设置包含频率、按计划日期或完成日期重复、结束日期或持续重复。 | [1] 开篇、Use recurring dates、Add a recurring date using the scheduler |
| Todoist：任务与完成记录 | 完成一次后，重复任务仍留在项目中，日期移至下一次；不会因此进入项目的已完成任务列表。每次完成会记录到 Reporting；已完成次数可显示于 Today、Upcoming、项目日历和 agenda 布局。文档明确称已完成次数是工作记录，不能重新打开、改期或重排。 | [2] Complete a task with a recurring date、See when you completed a recurring task |
| Asana：目标与子目标 | 可以创建子目标，将大目标拆成较小部分；目标可关联支持它的项目、portfolio 和任务。目标可设季度、半年、年度或自定义时间范围，并可按关联子目标或项目跟踪进度。 | [3] Define your target and timeline、Divide and conquer、Tie it together、Update automatically |

证据边界：以上是文档描述的交互语义，不证明产品底层如何存储实例。Asana 的目标时间范围不等于“重复习惯的周/月汇总”；Todoist 的完成记录也不等于“目标树中的按需历史抽屉”。本次没有证据表明任一产品完整实现下述组合设计。未采用返回 404 的 Asana / ClickUp 帮助链接，也未据此推断它们不支持相关功能。

## Taskbook 设计建议（非竞品事实）

**原则：目标树承载目标分解与重复规则，执行记录不充当子目标。** 借鉴 Todoist 对重复任务与次数记录的区分 [1][2]，以及 Asana 的目标 / 子目标关系 [3]，组合为以下方案：

1. **目标树只保留一个重复行动节点。** 例如 `提升英语 → 听力训练 → 每天听 20 分钟`，同行摘要显示 `每天 · 至 12/31 · 下次 9/11`。展开目标只出现子目标、一次性任务与重复行动，不展开 365 个日期行。规则节点使用重复标识，完成“本次”与停止重复分开操作。
2. **周期摘要代替日期子树。** 行内或详情默认显示本周摘要，例如 `本周已完成 4 次 / 计划 7 次`；切换周、月、年再查看对应汇总，不把每个周期都生成为目标节点。明确区分“本期计划次数”和“截至今日应完成次数”，避免将未来日期算作漏做；暂停、跳过及规则变更如何影响分母须单独定义。
3. **历史按需展开。** 点击摘要或“查看记录”打开详情，默认当前周期，按日期筛选并分页 / 按需加载。展示计划日期、实际完成时间及完成 / 跳过等状态；未来预览与历史记录分开，不在目标树预铺全年实例。此入口与加载方式是本项目建议，不是上述文档已证实的产品功能。
4. **目标进度与习惯执行率分开。** `听力达到某水平` 是结果，`每天练习` 是支持行动；不默认用打卡百分比等同目标达成度。子目标采用明确验收条件，重复行动显示周期执行率；需要汇总到目标时显式定义指标和权重。[3] 仅支持目标关联工作与进度跟踪的事实，不证明这一计算策略。

验收建议：一年期每日习惯在目标树仍只有一个行动节点；完成一次不完成整个目标、不终止规则；周/月摘要可追溯到相应记录；查看历史不改变目标树结构。改整条规则与调整单次执行应有明确作用范围。

## 官方来源

- [1] Todoist Help，*Introduction to recurring dates*。https://www.todoist.com/help/articles/introduction-to-recurring-dates-YUYVJJAV 。访问：2026-09-10。
- [2] Todoist Help，*Complete a task with a recurring date*。https://www.todoist.com/help/todoist/features/complete-a-task-with-a-recurring-date-dmI6SVqdP 。访问：2026-09-10。
- [3] Asana 官方产品说明，*Explore Asana Goal Tracking Features & Capabilities*。https://asana.com/features/goals-reporting/goals 。访问：2026-09-10。仅引用正文明确的子目标、关联工作、时间范围与进度跟踪描述，不采用页面中相互矛盾的 dashboard 表述。
