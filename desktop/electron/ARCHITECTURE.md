# 桌面运行时

```
Electron 沙箱 renderer（React / Next.js RSC）
    | Electron 本地 protocol handler（虚拟 HTTPS 来源，无网络）
Electron main（边界校验、取消、流控制、窗口/菜单）
    | child_process IPC（JSON + base64 字节，带请求 ID，无 V8 版本耦合）
独立 Node 24 worker（原有 Next request handler）
    | 内存 Duplex；不创建监听器、不连接环回端口
WorkAsis 原有 routes / lib / Markdown writer / SQLite
```

虚拟协议保存 Next.js 的路由、RSC、流式响应、HTTP 方法、Cookie 和二进制语义，
并不是启动 HTTP 服务。生产子进程禁止通用 listen；主动开启 AI 时，唯一例外是
经过共享凭据校验且只转发三个内部 API 的回环回调入口。核心请求仍走 IPC；代理仅处理实际网络请求，
本应用的核心访问不产生网络连接。未使用全局代理绕过、禁用 TLS 验证或
关闭 Chromium 沙箱。渲染进程不能直接调用 Node；仅允许自身来源的资源，
默认拒绝外部网页、不启动同步定时器，Obsidian open URI 交给本机系统。
用户主动配置的外部业务服务不属于离线承诺。

## 可选 DSH 原生运行时

使用锁定的上游 DSH 发布包与 WorkAsis 自有插件，安装时一并打包，不改写上游代码。
AI 未开启时不会启动 DSH，也不监听 TCP。开启后仅在 127.0.0.1 启动专用随机端口，
认证代理要求进程级密钥；渲染器的 /dsh/ 资源与原生 RPC 经原 IPC worker 转发，
不依赖 Chromium 网络代理或浏览器。既有 HTTP stream adapter 承载 realtime mux。
回调入口仅允许 ai-policy、ai-context、agent-tools 三个内部 API，密钥不交给渲染器。
退出应用回收原生运行时；不预配外部模型、同步或登录。

`memory-http.cjs` 使用 Node 公共 http/stream API 适配已支持的 Next 自定义
server 接口，集中维护而非逐一替换 82 个 route handler。
`bridge.cjs`：有界请求、取消、状态/头/流的 IPC 转发。
`runtime-env.cjs`：共享旧便携数据路径、白名单环境变量。
`main.cjs`：单实例、原生窗口、虚拟来源、安全策略、退出回收。
`package.ps1`：锁定依赖、真实 Windows ZIP 解压后验收。

限制：旧 WinForms 便携版与桌面版共用文件，升级前应退出旧版，不能同时运行。
旧的浏览器本地偏好（主题等）不自动迁移，业务数据不搬迁、不同步。
Electron 默认内存占用与体积高于浏览器启动器；Mac 尚未打包验证。
