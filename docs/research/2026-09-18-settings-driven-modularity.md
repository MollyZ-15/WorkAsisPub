# 设置驱动的模块化：内置开关、集成配置与插件安装

调研日期：2026-09-18。**状态：研究，非已批准设计。** 本文仅依据公开第一方文档及仓库领域文档提出建议，不构成实现、迁移或验收授权。未读取个人配置值、vault、数据库或凭据，未调用用户集成；不修改生产代码、不提交。

## 核心结论

WorkAsis 当前需求更接近 **Obsidian 的内置功能开关 + Home Assistant / Grafana 的集成配置**，不是插件市场。应区分三件事：启用已经随产品交付的代码、为已有 adapter 配置连接、获取尚未安装的代码。开发者能通过 interface 增加 adapter，不意味着用户必须经历安装插件的流程。

## 四个官方案例

| 案例 | 文档明确建立的事实 | 可借鉴之处与证据边界 |
| --- | --- | --- |
| **Obsidian：Core / Community plugins** [1][2] | Core plugins 随应用内置，部分默认关闭，在 Settings > Core plugins 启用。Community plugins 则有 Browse、Install、Enable；安装后仍需启用，已有插件可禁用而不卸载。官方团队也维护经社区目录分发的插件。 | 最贴近「设置页开关」的例子。**是否内置与是否官方维护是两条轴**。文档能证明分发、启用、配置、卸载有别；不能证明每个 core plugin 禁用时如何清理任务、释放内存或撤销外部副作用。 |
| **Home Assistant：Integrations / Apps** [3][4][5] | Integrations 连接设备及外部软件；Settings > Devices & services 中选 integration、完成配置，且可以 Add entry 增加配置实例。Apps 是与 Home Assistant 并行运行的独立软件，经 Settings > Apps 的商店安装。**2026.2 起 add-ons 正式改名为 Apps**；当前概念文档称 Apps 仅受 Home Assistant OS 支持。 | 把「配置连接」与「安装另一个程序」分开。Mosquitto App 提供 MQTT broker，MQTT integration 负责连接它。不能把所有 integration 都说成无下载的内置代码：文档另有 custom integrations，本文未核实所有依赖的获取过程。配置教程也不是所有集成都有相同认证/测试按钮的证明。 |
| **Nextcloud：Apps** [7] | 包括内置 apps 与额外 apps；Apps 页负责启用/禁用，详细配置主要在管理员/用户设置或 config.php。有些可仅向特定组启用。**点击 Enable 时，若 app 不在当前安装中，会下载、安装并启用。** | 证明模块管理和详细配置可以分开，也提醒同一个按钮可能掩盖软件获取过程。WorkAsis 不宜照搬这个混合语义。文档未证明所有 app 禁用都会同步终止全部工作，组可见性也不能直接等同执行隔离。 |
| **Grafana：内置数据源 / 额外插件** [8][9][10] | Grafana 自带多种数据源支持，额外数据源可安装插件；Prometheus 明确预装，无需手动安装。用户添加连接实例，配置地址、认证，再 Save & test。配置页按后端类型区分能力；Default 开关只是设为默认。秘密配置与普通配置分开，保存后的秘密不再回传浏览器原值。 | 最直接支持「已有 adapter + 连接卡片 + 配置/测试」模式。**Default 不是 enable，测试连通不等于全部能力可用**；文档没有为所有数据源建立统一的总启停开关。秘密保护是明确设计，不是 password 输入框本身带来的安全性。 |

## 不能合并成一个布尔值的状态

以下是跨案例归纳与 WorkAsis 建议，不是上述产品共同规定的状态机。

| 维度 | 应回答的问题 | 不应混淆 |
| --- | --- | --- |
| 代码是否存在 | adapter 已随版本交付，还是需要另外获取？ | 开启内置功能不应暗中下载安装软件。 |
| 配置是否完整 | provider、地址、认证和作用范围是否已设置？ | 保存配置不应自动授权启动同步。 |
| 用户是否启用 | 是否允许这个 module 执行新的工作？ | 配置齐全不代表用户同意运行。 |
| 运行是否健康 | 连接/认证是否成功，依赖是否可达？ | 暂时失败不应清除启用意图、配置或历史。 |
| 能力是否可用 | 当前 provider、版本、权限实际支持哪些操作？ | 声明能力、获得授权、探测成功是不同事实。 |
| UI 是否显示 | 是否显示导航、卡片或入口？ | 隐藏入口不等于禁用后台执行，也不是授权控制。 |

Home Assistant 开发文档给出一个具体的执行语义例子：entity 的 `disabled_by` 非空时，不会经 `async_add_entities` 加入 Home Assistant；其生命周期注册需配合此规则，免重启应用变更还取决于 integration 是否支持 unloading。[6] **这仅证明 entity 层的行为，不能外推为整个 integration 不再联网。**

因此，若 WorkAsis 使用「关闭功能/同步」文案，建议在服务端执行入口与调度处共同实施禁用；仅隐藏 UI 时应写「隐藏入口」。停用后的在途任务如何收尾、是否终止自有进程、哪些历史仍可读取，必须另行定义和测试，不能从竞品开关外观推断。

## WorkAsis 候选 UX

1. **设置 > 可选功能**：对随产品交付的 module 提供名称、简短用途、开关和必要配置入口；不出现安装、版本市场、卸载的主流程。新安装保留最小核心体验，非必需功能按需开启；具体默认清单待批准。
2. **设置 > 集成**：用连接卡片承载「选择 provider > 配置地址/认证 > 测试连接 > 启用」。已配置卡片展示启用意图、最近测试/同步结果、实际能力与错误原因；允许关闭后编辑配置或显式测试，但测试不隐式开启定时同步。卡片代表连接实例，不代表需要下载的代码包。
3. **设置 > AI**：独立呈现 AI 开/关、harness 选择及配置、运行时健康、模型可用性。遵守 [CONTEXT.md](../../CONTEXT.md) 的既有定义：AI 运行时拥有本机 dsh 生命周期，ready 表示认证代理 `/healthz` 能触达上游 dsh web，**不表示模型能用**。凭据缺失、模型不可用与 harness 未运行分别提示，不用一个绿色开关替代诊断。
4. **能力与秘密配置分离**：能力说明显示读/写、手动/定时同步等实际支持范围，AI 按实际 harness/model 能力显示操作；不支持的操作禁用并说明原因。认证单独处理，保存后仅显示「已配置」及替换/清除入口，不从普通设置读取响应、日志或导出中回显秘密。Grafana 的 `jsonData` / `secureJsonData` 是依据 [10]，不是要求 WorkAsis 使用相同存储机制。
5. **保留已有设置**：新安装最小化不等于升级时重置现有用户；保留既有启用状态、连接配置、绑定和历史，不以改名重新建连接。遵循 [ADR 0001](../adr/0001-surrogate-identity.md) 的稳定身份约束，集成绑定仍锚实体 ID，而非显示名称。此次未盘点现有设置格式，转换策略仍待核实。
6. **暂缓 marketplace**：只有未来确实需要分发未随产品交付的第三方代码时，再研究来源信任、版本兼容、签名、安装/卸载和隔离。外部 harness 程序若缺失，应明确提示依赖未满足，不能把「开启」当作自动安装授权。

## 开发者扩展方向

这是研究建议，不是对当前源码已实现结构的断言：在实际变化的同步 provider / AI harness 处建立 **seam**，由具体 **adapter** 满足小而明确的 **interface**。interface 除调用形式，还须包含能力、必要配置、错误、测试和停用语义；不要强行让同步与 harness 共用一个万能 interface。

把认证、协议差异、结果归一化及必要生命周期处理留在对应 **module** 内，以 **depth** 为调用方提供 **leverage**，以 **locality** 将新增 provider 的修改集中在 adapter、注册信息和契约测试，而不是在设置页、调度器与业务调用处散布 provider 分支。注册是集中接入点，不承诺完全零修改；复用范围应由真实 adapter 差异验证，不先建通用插件框架。

优先评估随应用构建/发布的 adapter。以上文档**不能证明 Next.js 中任意运行时插件加载、热卸载、独立发布或沙箱执行很容易**，更不能证明当前部署支持它们。它们与「设置驱动的内置 module」是不同工程问题；本次未研究 Next.js 动态装载机制，也不提出实现承诺。

## 来源与限制

均于 2026-09-18 使用 `webfetch` 获取。下列编号对应正文；没有登录竞品做实机验证，未运行 WorkAsis 测试，未审计现有开关是否真正阻断执行。未证明所有产品遵循同一种 architecture，也未将建议提升为批准设计。

1. Obsidian Help, **Core plugins**：https://help.obsidian.md/plugins 。页面为 JS 壳，实际读取其 HTML 声明的官方正文：https://publish-01.obsidian.md/access/f786db9fac45774fa4f0d8112e232d67/Plugins/Core%20plugins.md 。
2. Obsidian Help, **Community plugins**：https://help.obsidian.md/community-plugins 。同样读取官方正文：https://publish-01.obsidian.md/access/f786db9fac45774fa4f0d8112e232d67/Extending%20Obsidian/Community%20plugins.md 。最初尝试官方 GitHub raw 路径超时/transport error，未据失败响应作证。
3. Home Assistant, **Concepts and terminology**：https://www.home-assistant.io/getting-started/concepts-terminology/ ，重点 Integrations / Apps。
4. Home Assistant, **2026.2: Home, sweet overview**：https://www.home-assistant.io/blog/2026/02/04/release-20262/#add-ons-are-now-called-apps ，明确更名时间及 Apps / Integrations 分工。
5. Home Assistant, **Adding integrations**：https://www.home-assistant.io/getting-started/integration/ 。试探的 `/docs/configuration/integrations/` 返回 404，改用本页。
6. Home Assistant Developer Docs, **Entity registry and disabling entities**：https://developers.home-assistant.io/docs/entity_registry_disabled_by/ 。
7. Nextcloud, **Apps management**：https://docs.nextcloud.com/server/latest/admin_manual/apps_management.html 。本次 `latest` 返回 **36 upcoming** 手册，不是稳定版行为的逐版本核实；本文不据此判断版本发布时间。
8. Grafana, **Data sources**：https://grafana.com/docs/grafana/latest/datasources/ 。
9. Grafana, **Configure the Prometheus data source**：https://grafana.com/docs/grafana/latest/datasources/prometheus/configure/ ，重点预装说明、Authentication、能力表与 Save and test。
10. Grafana Plugin Tools, **Add authentication for data source plugins**：https://grafana.com/developers/plugin-tools/how-to-guides/data-source-plugins/add-authentication-for-data-source-plugins ，重点普通配置/秘密配置及服务端使用秘密。

仓库依据仅为 `CONTEXT.md`、`docs/adr/0001-surrogate-identity.md` 与既有 `docs/research/` 写作约定；本研究未修改领域模型或新增 ADR。
