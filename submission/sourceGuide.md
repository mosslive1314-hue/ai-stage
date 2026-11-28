# AI Stage 源码与构建说明

源码快照日期：2026-11-28。该包包含完整修改后的 Toonflow 编辑器源码、AI Stage 业务源码、构建与部署脚本、筛选后的运行证据。它比旧的增量审阅包完整，但不是离线安装包；不含 node_modules、模型权重、账号密码、历史数据库或用户项目数据。依赖安装和干净 DGX 全栈复现尚未重新执行，不能把源码打包检查当成空白机器验收。

## 代码入口

| 路径 | 作用 |
| --- | --- |
| `src/historyStore.ts`、`actorPlanner.ts`、`sageDelegation.ts` | 世界历史、角色权限、模型提案与 Sage 委托 |
| `src/takeStore.ts`、`filmJobs.ts`、`stageGateway.ts` | Take 落盘、成片任务和同源工作区授权 |
| `vendor/Toonflow-app-master/apps/web/src/pages/stage/` | AI Stage 项目入口 |
| `vendor/Toonflow-app-master/packages/nodes/trumanMap/src/` | 三维片场、控制权、快照、历史、Take 和双输出适配 |
| `deploy/spark/` | 单台 DGX 的模型、工作台、Sage 回调和渲染适配 |
| `deploy/modelscope/` | 仅承担 HTTPS 接入的创空间容器 |

## Windows 开发环境

安装 Git、PowerShell 7、Python 3 和 Bun 1.4.3。安装依赖需要访问包仓库；以下命令针对解压后的副本，不在运行中数据目录执行：

```powershell
pwsh -File scripts/setupSource.ps1 -InstallDependencies -Build
pwsh -File scripts/startLocal.ps1
```

本地入口为 `http://127.0.0.1:5300/#/stage`。`setupSource.ps1` 只准备 Web、场景节点、历史服务及远程发布物，不构建桌面安装包。首次启动会创建独立数据目录；不复制原作者的用户数据。未配置模型时仍可布置场景、保存和录制。模型配置另用 `scripts/configureStageModel.ps1`，只接收 loopback 私有接口，凭据由交互输入。

## 其他项目的获取与连接

```powershell
pwsh -File scripts/fetchSources.ps1 -ListOnly -IncludeSage -IncludeVork
pwsh -File scripts/fetchSources.ps1 -IncludeSage -IncludeVork
```

脚本获取固定提交，遇到已有且不同的目录时保留并停止；不会用上游最新代码覆盖本包的编辑器修改。Sage 需要在 DGX/Linux 安装；本地源码包中的 `sageSdpa.patch`、`sageGatewayBind.patch` 对应运行适配。OpenFilm 与 vork 的依赖仍需按其固定提交文档安装；上面命令只获取源码，不下载模型或启动 GPU 服务。vork 可选，许可证见其上游 LICENSE。

四个项目的实际连接和版本见 `architecture.md`、`dependencyPins.json`。Toonflow 原始压缩源码没有可核验的 Git HEAD，本包以逐文件 SHA-256 标识修改快照，不编造上游提交号。

## 单台 DGX 与创空间

`deploy/spark/README.md` 记录当前 ARM64 / GB10 的实际部署、模型、端口及缓存环境限制；`scripts/buildRemote.ps1` 生成 `build/remote`。OpenFilm 运行适配使用固定 Node 24.22.3、Playwright 1.61.1 和 FFmpeg。`runWeb.sh` 拒绝已占用的端口，不应与同一实例重复启动。首次账号配置经 `configureWeb.js` 的 stdin 输入；已有库拒绝重新初始化。

魔搭入口使用 `deploy/modelscope/` 和 `scripts/buildStudio.ps1`，所有创作数据仍在 DGX。创建专用转发密钥，在平台密文变量中填写，不放入源码、构建参数或镜像。对外只提供工作台，模型与管理服务保持私有。现有 Sage 基础镜像来自节点缓存，这是干净节点复现的明确缺口，详见 `readiness.md`。

## 包完整性与许可证

`sourceManifest.json` 列出每个文件的字节数与 SHA-256。生成器 `scripts/packageSource.py` 会扫描本机已知当前凭据、拒绝私钥、排除运行时目录，并读取 ZIP 验证每项哈希。该检查不等同于通用秘密检测，也不替代干净安装。

保留 `vendor/Toonflow-app-master/LICENSE` 及 `submission/licenses/` 中的上游声明。Sage / OpenFilm / vork 获取后应保留各自完整声明。AI Stage 自有新增代码采用根目录 MIT 许可证；该许可不替代或改变第三方条款。公开仓库地址为 https://github.com/mosslive1314-hue/ai-stage ，以实际发布结果为准。

## 六对象示例

`submission/exampleStage` 仅含原六对象场景和固定名称的画布文件，无历史连接、快照、账号或 Take。复制整个文件夹到新的可用工作区，再用“打开片场文件夹”选择它；首次保存检查点将建立独立历史。保留目录结构和 `白模预演.json` 固定入口名，不只复制 scene.json。示例为现有场景的静态副本，不会改变原世界。

私有 SSH 转发需显式提供节点地址和端口，并将经本人核验的主机公钥记录放在 `tools/spark_known_hosts`。源码不内置借用节点地址或主机指纹：`pwsh -File scripts/connectRemote.ps1 -HostName <节点地址> -Port <SSH端口> -UserName <节点用户>`。
