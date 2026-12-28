WorkAsis 桌面版（Windows x64，预览版）
========================================
1. 将 ZIP 全部解压到您有权限的目录。
2. 如已有旧便携版，请先关闭旧版启动器及浏览器页面。
3. 双击 WorkAsis.exe，直接进入独立窗口。无须安装 Node、npm、Docker。
4. 正常退出或关闭窗口即可。不要同时运行两种版本。

桌面界面通过应用内部 IPC 访问业务逻辑；虚拟地址 workasis.invalid
仅在软件内部使用，不是网络服务地址。不监听 TCP 端口，不改系统代理。
核心功能离线运行，不配置任何同步。AI、外部服务默认关闭。
数据默认保存在 %LOCALAPPDATA%\WorkAsisPub\：
  vault\       Markdown 笔记和任务
  data\app.db  应用数据库
  data\index.db 可重建索引数据库
  electron-profile\ 桌面窗口偏好
从设置可切换本地 vault。安装 Obsidian 后，首次请手动打开该文件夹作为仓库，
之后可在 WorkAsis 中打开 Obsidian。卸载软件时无需删除数据目录。
公司电脑请遵守所在组织的软件、安全与数据管理规定。
此为未签名预览版，不能保证所有受管企业终端允许启动。
