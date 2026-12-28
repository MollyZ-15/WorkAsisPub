WorkAsis 桌面版（Windows x64，预览版）
========================================
1. 将 ZIP 全部解压到您有权限的目录。
2. 如已有旧便携版，请先关闭旧版启动器及浏览器页面。
3. 双击 WorkAsis.exe，直接进入独立窗口。无须安装 Node、npm、Docker。
4. 正常退出或关闭窗口即可。不要同时运行两种版本。

桌面界面通过应用内部 IPC 访问业务逻辑；虚拟地址 workasis.invalid
仅在软件内部使用，不是网络服务地址。不监听 TCP 端口，不改系统代理。
核心功能离线运行，不配置任何同步。AI、外部服务默认关闭。
AI 可选：设置中心 → 桌面 AI（DSH SDK）→ 配置 DeepSeek API Key → 显式开启。
凭据仅在进程内保留，也可由获准的 WorkAsis 专用启动环境变量 WORKASIS_DEEPSEEK_API_KEY 提供。
开启后今日鼓励与手动复盘会把本次所需资料发送至 DeepSeek 官方模型，
仅在公司许可时使用；不嵌入 DSH 网页，不运行 Shell，复盘历史工具仅查本次范围。
数据默认保存在 %LOCALAPPDATA%\WorkAsisPub\：
  vault\       Markdown 笔记和任务
  data\app.db  应用数据库
  data\index.db 可重建索引数据库
  electron-profile\ 桌面窗口偏好
从设置可切换本地 vault。安装 Obsidian 后，点击「在 Obsidian 中打开」；
若尚未登记，软件会打开仓库管理器并显示可复制的完整路径，请选择「打开文件夹作为仓库」。
登记后，再点按钮将按唯一仓库 ID 打开；软件不修改 Obsidian 配置，不重启或启用同步。
卸载软件时无需删除数据目录。
公司电脑请遵守所在组织的软件、安全与数据管理规定。
此为未签名预览版，不能保证所有受管企业终端允许启动。
