# Windows 桌面构建与启动验收

2026-11-26。在本项目 tools/hutch 和 tools/desktopBuildTemp 内准备 SDK，未改用全局 Hutch。依赖锁定 Electrobun 2.0.5 / Hutch 0.28.2 / Cottontail 0.7.3，桌面携带官方 Bun 1.4.4；Web 验证环境继续使用修复后的 Bun 1.4.3。

完整桌面构建成功，见 logs/desktopNativeBuild.log。产物位于 vendor/Toonflow-app-master/build/desktop/artifacts：

- stable-win-x64-toonflow.tar.zst：81,754,887 B，包含完整应用、Web、节点和运行时。
- win-x64-toonflow-Setup.zip：82,202,478 B，SDK 生成的安装归档。
- stable-win-x64-update.json：更新清单。

不能直接运行构建暂存树中的 bin/launcher.exe：该外层安装启动器报告缺少安装元数据。已将更新归档检查成员后解压到 experiments/desktopNative/unpacked，运行其中真正的 toonflow/bin/launcher.exe，实际启动捆绑 Bun 和原生 WebView2 窗口，加载本地 61433 端口的首次启动页。通过 Windows accessibility 与截图确认 Toonflow 登录/稍后配置界面真实显示。该页不需要接入模型才能显示；未提交登录、验证码或模型配置。

启动时设置 TOONFLOW_DATA_DIR=本目录/data，实际生成独立 settings、nodes、tools、ext、skills。没有复制用户模型密钥。启动记录见 unpackedLaunch.json，运行日志见 logs/desktopUnpacked.*.log。

这只完成**桌面构建和首次启动冒烟验证**。未将 SDK 的安装 ZIP 当作已验收的正式 NSIS 安装器：NSIS 本机缺失，官方下载页被 Cloudflare 拦截，尚未完成自定义 NSIS 打包、安装/卸载和自动更新实机验收。没有配置代码签名。AI Stage 历史/Take 服务目前仍为独立本地进程，也没有宣称已嵌入桌面安装包。桌面动态端口的历史连接与全链路编辑验收仍待完成。
