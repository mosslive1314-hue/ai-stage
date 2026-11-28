# AI Stage · 互动叙事工作台

在同一个三维片场中，让角色根据自己的观察与历史行动，随时真人接管，恢复历史分支，再把实际表演保存为 Take 和影片。

[在线体验](https://modelscope.cn/studios/Moss614/AIStage) · [评审操作说明](submission/reviewerGuide.md) · [操作实录](submission/media/aiStageDemo.mp4) · [四项目联通](submission/architecture.md)

![AI Stage 实际工作台](submission/media/demoOverview.jpg)

操作实录约 3 分 6 秒，标注自动化界面操作、保留真实等待时间，包含模型行动与反馈、接管、历史分支和成片下载。

当前为集成开发版，提供一键进入共享示例片场的体验入口，无需填写账号密码。共享空间中的修改会被其他访客看到；原项目与管理权限隔离。仓库不包含运行时账号凭据、模型密钥或用户数据库。

## 已实现的主流程

- 独立 AI Stage 项目页与常驻工作区，复用 Toonflow / TrumanMap 三维片场。
- 双角色文字交流、人物各自设定与私有知识、真人接管改词与交还续演；台词按实际听众和分支记录。当前为有限轮次文字版，见 [验证与边界](experiments/dialoguePerformance/README.md)。
- 角色观察与历史 → Qwen 限定行动提案 → 程序许可 → 实际执行 → 反馈；支持有上限的串行行动。
- 真人接管/交还、稳定 ID、世界检查点、分支恢复和旧任务隔离。
- Take 记录与回看，OpenFilm 多机位 MP4，vork 离线工程出口。
- 单台 DGX Spark 的私有服务与魔搭 HTTPS 入口、账号工作区授权。

## 源码与复用

本仓库包含完整修改后的编辑器、业务源码、锁文件、部署脚本和六对象静态示例。Sage、OpenFilm 和可选 vork 上游源码按固定提交获取，模型权重和已安装依赖不随仓库分发。

预览版本下载包保留发布时的代码；双角色文字交流等后续更新以本仓库 main 分支及对应验证记录为准。

```powershell
pwsh -File scripts/setupSource.ps1 -InstallDependencies -Build
pwsh -File scripts/startLocal.ps1
```

需要 Bun 1.4.3 与 PowerShell 7；这些命令构建 Web 工作台，不构建桌面安装包。完整步骤、额外模型/成片依赖及限制见 [源码说明](submission/sourceGuide.md) 和 [DGX 实际部署记录](deploy/spark/README.md)。

## 当前限制

实时双工语音、MOSS Live 角色对白、口型、长期并行调度尚未完成。vork 仅导出离线工程，没有线上托管渲染。已有缓存环境的 DGX 部署通过，不等于干净基础镜像或空白节点一键复现。公开入口外部 HTTP 可达；完全未登录魔搭的新访客浏览器端到端仍待最终核验。

功能证据及适用范围见 [提交清单](submission/readiness.md)。静态成片不能证明 AI 行动，真实模型行动与工具操作分别记录。

## 许可证与致谢

AI Stage 新增代码采用 [MIT](LICENSE)，Copyright © 2026 mosslive1314-hue。第三方代码保留自己的版权和许可，根许可证不覆盖或改变这些条件。

| 项目 | 作用 | 原许可 |
| --- | --- | --- |
| [Toonflow / TrumanMap](https://github.com/HBAI-Ltd/Toonflow-app) | 场景与编辑器基础 | MIT，保留 HBAI-Ltd 声明 |
| [Sage-Interaction](https://github.com/InternLM/Sage-Interaction) | 模型与委托 | Apache-2.0 |
| [OpenFilm](https://github.com/openfilm/openfilm) | 影片输出 | MIT 及第三方声明 |
| [vork](https://github.com/voyager-so/vork) | 可选离线工程 | vork Preview License，source-available |

完整版本见 [依赖清单](submission/dependencyPins.json)，声明副本见 [licenses](submission/licenses)。Qwen 等模型须另行获取并遵循各自条款。
