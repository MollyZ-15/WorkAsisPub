# 不背单词接入

## 当前状态（2026-09-11）

已实现用户 ID 直连，不再要求 Cookie 或自定义网关。真实只读请求及临时 vault 端到端实测通过；生产配置和生产 vault 未写入。**手动页面入口仍有来源账本契约缺口**，见下文，不应称为所有入口全部完成。

## 使用

1. 设置页打开不背单词弹窗，填写本人 App「头像 → 设置 → 底部 ID」。也可填带 `userId` 的 `https://learnywhere.cn/...` 分享链接，链接不是必需项，也不会被访问。
2. 主动选择真实、未归档的习惯和数量（均按 id 绑定，无默认项）；vault 还没有数量时可在弹窗内直接新建。保存绑定不联网、不写 Daily、不自动导入。
3. 保存用户 ID，点击只读检测。逐日预览显示日期、新学、复习、条数和实际范围。检测只写应用级预览，不写业务笔记或统计库。
4. 与本人 App 核对后，明确确认归属并导入。默认请求最近 30 天，但当前接口通常只返回最近 7 天；仅导入预览中符合起始日期的记录，不补造历史。
5. 成功后后台每 30 分钟同步；手动同步遵守相同互斥、到期时间和退避。断开停止同步、清除连接 ID，保留历史。

## 协议与证据

- 公开参考：[sidHelper.js](https://github.com/Y-Q-Y-SJ/vocab-card-/blob/2831f7a270d7f52956b037f98c51fbfcf0477ebc/src/sidHelper.js)、同提交 `src/api.js`。已读取同提交 LICENSE，MIT，Copyright (c) 2026 Vocab Card Contributors。实现按公开协议事实独立编写，没有复制模块源码。
- 官方域名证据：`https://www.bbdc.cn/index` 的导航直接链接 `https://learnywhere.cn/lexis/privacy`、`/lexis/agreement`、`/bb/production/notification`；官方页面登录脚本也使用该域名的 `/api/user/logoff-type`。
- 本地 Node 端把 `user_id` 等固定协议字段编码为 `des-ede3-cbc`，Base64 每 60 字符空格分组后 `encodeURIComponent`。只读 GET 固定 `https://learnywhere.cn/api/bb/dashboard/profile/search?sid=...`，不带 `type`、Cookie 或 Authorization。禁止重定向，20 秒超时。
- 每次读取额外请求同地址的匿名基线（不含用户标识）。先严格解析协议和数量日期，再比较标准化记录；与匿名同值、空记录、错误信封、重复日期或非法数量均拒绝导入。匿名对照不可用也失败关闭，不假成功。
- 这是一项社区观察到的协议，不是官方承诺稳定的开放 API。差异记录证明请求获得了不同于匿名的记录，**不证明账号所有权或身份认证**；用户仍必须核对。真实记录恰好与匿名一致时会保守拒绝。
- 上游完整日期优先；`MM-DD` 结合上游 `currentTimeMillis` 的上海日期处理跨年，短日期只接受近期窗口；「今日」优先远端时钟，缺失时使用 Asia/Shanghai 本地时钟。非法上游时钟不静默替换。

## API 契约

所有 POST 要求精确同源 Origin；所有响应 `Cache-Control: no-store`。GET 不联网、不初始化数据库，不回显用户 ID、SID、Cookie 或内部账号指纹。

```http
POST /api/bbdc
Origin: <与请求 URL 完全相同的 origin>
Content-Type: application/json

{"action":"configure","userId":"<本人 ID 或官方分享链接>"}
```

ID 只接受正十进制安全整数，无首尾空白、前导零或注入字符。分享链接必须为精确官方 HTTPS origin，不能带用户名密码，且只有一个 userId。无效输入返回 400 `invalid_user_id`。

```json
{"action":"bind","habit":"h_xxxxxxxx","quantity":"q_xxxxxxxx"}
```

- `bind` 独立于认证和联网，幂等；habit/quantity 只接受 `h_`/`q_` 实体 id（ADR-0001），不接受显示名；对应定义必须存在且未归档。400 `invalid_binding`，409 `habit_unavailable`。
- 绑定按 vault 隔离。已导入后改绑从上海次日生效，不早于原范围，不改历史、不自动重新确认旧日期。
- `diagnose` 返回 token、records、count、from、to、accountKnown。这里 accountKnown 表示有稳定本地 ID 绑定标识，不是上游身份核验。预览有效期 10 分钟，绑定 ID、vault。
- `confirm` 接收 token、habit、quantity（必传，同 bind 的 id 契约）、since；`sync` 手动同步；`disconnect` 停用。失败同步返回 502，不返回虚假 200 成功。
- 状态保留 `channel: "bbdc"`、`binding: {habit,quantity,effectiveFrom} | null`、configured、paused、requiresConfirmation 等既有入口契约。原生 `transport: "native-sid"`，检测通过 `verification: "records-distinct-from-anonymous"`，`upstreamVerified: false`（没有所有权证明）。configured 仅表示本地已保存。
- 其他表单一键绑定只调用 bind 并刷新 `/api/bbdc` 与集成设置缓存，不调用 diagnose/confirm/sync。名称匹配只能建议，不能自动绑定。
- 设置确认/同步后刷新 habits、goals、dashboard、stats、review、bbdc、quantities、taskbook 的 SWR 缓存及 Router。

## 数据和调度

- `bbdc` 分账号保留新学/复习；`quantity_bbdc` 是权威新学快照；`quantity_manual` 保留人工补报和 extra 原值。目标仅计新学，复习不加入数量。
- 派生数量 = 有远端时取远端新学，否则取人工补报累计，再加 extra；重复远端快照不相加。远端明确零值可纠正数量，缺失日期保持不变。
- `habit_sources` 分离 manual、bbdc、quantity；任一来源为 true 即完成。new/review 任一大于零产生 BBDC 打卡；撤销该来源不撤销人工打卡。
- app.db 保存 ID、预览和连接状态，应保护本地数据库与备份权限。SID 即时生成不保存、不回显。新 ID 路径忽略 `BBDC_GATEWAY_URL`，绝不把 ID 发给第三方。
- 旧持久化 Cookie/网关通道的 service/client 仍保留以免破坏已有状态和内部接口；新配置 API/UI 只接受 ID，配置 ID 会清除旧 Cookie。旧网关契约仍是 `{authenticated:true,accountId,records:[{date,learned,reviewed}]}`，不是官方协议。旧 `configure(cookie)` 为内部既有接口，不是新用户默认入口。
- 账号或 vault 变化要求重新确认；断开有持久化停用状态，不从环境变量自动恢复。后台一分钟轮询，成功后 30 分钟到期；失败指数退避至多 6 小时，401/403 暂停。`BBDC_SCHEDULER_DISABLED=1` 可禁用后台。
- 单 Node 进程锁，不支持多个副本并发写同一个 app.db/vault。跨多日没有全批事务；中途失败保留已写部分，幂等重试。每次写后重建共享统计索引。

## 共享入口缺口

只读核查当前 `lib/vault/records.ts`：它在 57–70 行识别来源管理记录并返回冲突，保护了账本不被覆盖，**但尚未调用** `manualQuantity` / `sourceCheck`。因此同步后页面对同一数量/习惯的人工修改可能返回 409。本轮遵守并行边界，没有修改 records.ts、taskbook/goals/habits 表单。

剩余契约：在同一 checked write 与 operation receipt 范围内调用 `manualQuantity(data,name,value,"supplement"|"extra")` 和 `sourceCheck(data,habit,done,"manual")`；人工 replace 必须定义替换人工来源的语义，不能覆盖远端派生总量。当前临时 vault 测试已验证 ledger helper 的补报不双计、extra 独立、零值保留 manual，但这不代表页面入口已经接好。

## 验证记录

2026-09-11 实际执行：

- 测试先行确认原生模块缺失、配置 API 拒绝 ID、旧 UI 仍要求 Cookie；另以红灯确认失败 sync 原先返回 200，已修为 502。
- 本人授权只读实测通过：临时 vault 确认后，新学统计索引与习惯打卡统计均与预览一致；第二次真实读取同步后 Daily 文件完全不变。无生产写入，临时目录 finally 清理，不保留本人 ID、真实日期范围或个人统计数值。
- opt-in 实测命令：设置本机 `BBDC_LIVE_USER_ID` 后运行 `npm test -- tests/bbdc/native-service.test.ts`。默认跳过真实网络用例，synthetic fixture 不含本人记录。
- `npm run typecheck` 通过；`BBDC_SCHEDULER_DISABLED=1 npm run build` 通过（58 个静态页面生成）。
- 全量 `npm test`：109 文件，106 通过、3 失败；979 测试通过、3 失败、1 opt-in 跳过。失败为 `tests/agent/opener.test.ts:187`、`tests/agent/tools.test.ts:184`、`tests/habits/health.test.ts:221`，与此前记录的非 BBDC 失败一致；本轮未修改这些文件。

- 最终专项及相关回归：`npm test -- tests/bbdc tests/vault/records.test.ts tests/stats/habits.test.ts tests/api/integrations.test.ts tests/api/quantities.test.ts tests/api/habits.test.ts`，12 文件通过，76 测试通过、1 opt-in 跳过。BBDC 自身 35 通过、1 opt-in 跳过。
- 浏览器：使用机器已有 Playwright，隔离 HTTP 页面挂载实际 BbdcCard/BbdcDialog，API 使用 synthetic fixture。1440/390 宽度均完成绑定、ID 配置、预览、确认、同步、断开，验证设置刷新 6 次、Router 刷新 2 次、无页面异常、无保存 ID 可见回显。不等于生产登录全页或完整样式验收。临时脚本位于预批准 opencode 目录 `bbdc-browser.cjs` / `bbdc-browser.tsx`。
- `git diff --check` 通过。真实后台等待 30 分钟、部署多副本与生产登录全页面没有作为本次实测成功项。

### 本地提交隔离验证

2026-09-11 按用户授权仅提交 BBDC，习惯页面待后续打通。使用 `git checkout-index` 导出暂存快照，在临时目录链接现有 node_modules，未包含并行工作树文件：

- BBDC 与 integrations 专项：8 文件通过，46 测试通过，1 真实联网 opt-in 跳过。
- 全量：84 文件通过，5 文件失败；843 测试通过，30 失败，1 跳过。失败包括上述 agent/health 三项、taskbook/store 的 27 项及 taskbook/workspace 缺失模块导致的加载失败；纯 HEAD 快照复跑这些文件，全部复现。
- 类型检查未通过：taskbook 已提交代码缺少尚未提交的模块和类型支持。纯 HEAD 与暂存快照的完整诊断输出一致，没有新增 BBDC 诊断。
- HEAD 已有 VaultStore 跨实例共享队列；不纳入 store.ts 的并行 checked-write 扩展、records.ts、习惯界面及 taskbook 数据模型。BBDC 不依赖这些未提交改动。
