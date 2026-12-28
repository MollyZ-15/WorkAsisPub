# 独立桌面 AI：SDK + MCP
Windows 便携包的默认态是离线核心。Electron 与 Next 通过 IPC（虚拟 HTTPS）
通信，不监听 TCP。独立 AI 设置卡不打开 DSH 网页；只在用户配置凭据并启用后，
通过固定版本 DSH 0.2.2-rc.3 SDK 的 JSON-RPC stdio 拉起本地子进程。

- Provider: DeepSeek 官方 Messages API（Flash/V4 Pro），目前不宣称已支持所有 AI 助手；
  其他助手可实现同一 AgentGateway 接口。模型与工具协议版本固定。
- 职责：应用采集事实、绑定 vault / domain / period、呈现结果、校验和保存草稿；
  SDK 保持一次复盘内的多轮会话；MCP 只提供本任务不可变历史快照的分页读取，
  没有文件路径入参、写操作、命令或通用网络工具。空、未完整检索、失败均不伪造结果。
- 历史检索按日期范围分页：完整读取本次快照后才接受生成；生成稿仍需人工确认，
  不能保证模型对事实的解读绝对正确。工作侧复盘沿用 WorkAsis 原有任务和目标
  数据规则，不读取生活日记。
- 安全：专用空 DSH_HOME，不继承用户 DSH profile，拒绝所有额外工具的执行；
  不允许 SDK/MCP 监听端口，不读取用户的 DSH 凭据或任意环境变量。
  使用当前进程的 API Key 或显式专用启动环境变量；可明确勾选「记住本机凭据」，
  Electron 主进程通过 safeStorage（Windows DPAPI）加密独立文件，重启后恢复，
  清除凭据同时禁用 AI、停止任务、删除加密文件；不可用时不降级到明文。
  不写入数据库、日志、仓库，
  不绕过公司代理，不更改全局系统设置。网络推理将资料传给配置的模型服务，
  仅在组织政策允许的前提下启用。
- SDK ACK 是入队回执，不是结果。只接受本次 user/message 对应的完整 turn/end，
  失败、取消、超限、失去连接不自动重试；失败过程的局部输出不保存。
  复盘按 vault+domain 分开存储；保存前复查数据目录、模型配置和本次素材版本。
- 日记快照及 SDK 会话日志仅在本机临时任务目录存放，正常完成和取消后删除；
  强制断电/进程终止可能残留用户临时目录文件。
- 今日鼓励关闭或失败时保留规则模板; 仅有真实 SDK 结果才标记 AI 内容。
  缓存以 vault、日期、prompt 和配置指纹为边界。
- 安装独立桌面包不需要系统范围 Node、npm、Docker；AI 依赖随包固定。
  初期验证为真实 SDK/MCP + 隔离合成模型响应，未请求任何实际外部模型、
  未操作用户公司电脑。真实模型推理与企业端准入需用户的获准环境。

验收：`node tests/desktop-sdk/sdk-smoke.mjs` 验证固定 SDK 初始化、唯一工具可见、
实际工具调用、多轮、取消；`node tests/desktop-sdk/app-smoke.cjs`（先 build）
验证实际生产 IPC 路由；Windows 构建在解压的 EXE 中测试真实 Chromium 设置、
今日鼓励、历史复盘、重启、实际 Windows DPAPI 加密保存/重启恢复/清除与 Obsidian 跳转。合成模型只放入临时测试解压目录，
不随正式 ZIP 分发。
