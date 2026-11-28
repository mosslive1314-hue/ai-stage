# 统一 Take、影视出口与恢复验收

日期：2026-11-26。LLM、配音、ASR、口型均未接入。

## 已实现

原生 TrumanMap 节点提供录制、结束、选择 Take、随机定位、播放、退出回看及多机位导出。录制器使用同一历史服务的分支、代次和事件序号，保存完整起始世界、稳定资源绑定、根节点和逐骨骼姿态、可见性、形变权重以及世界/动画/镜头时钟。回看直接应用记录，不重新运行导航或决策；退出时恢复回看前现场，编辑文档保持独立。

Take v1 以起始头部哈希和连续分段哈希链标识事实。每 20 帧提交一个 gzip 增量段；段内第一帧为关键帧，后续为姿态差量。SQLite 在同一事务更新分段与索引，重复段只提交一次，冲突段拒绝。读取器按观测时间定位，仅缓存两个已解码分段。起始世界和历史检查点另占空间，不能把压缩分段体积当作整个工程体积。

导出读取同一 Take，按固定输出帧率保持最近一次观测姿态，用记录或新指定机位渲染。每个机位按最多 30 秒分片，通过宿主 WorkspaceFiles 写入当前工作区，再写 manifest.json 与 OpenFilm film.html。影片任务由本地服务固定调用 OpenFilm CLI，具有任务状态、取消和重启中断标记。当前初剪按机位等分；可修改 film.html 后重新渲染。原始跟随相机惯性未逐帧保存，属于记录姿态上的重新拍摄，不保证与原始视口像素完全相同。

## 已完成实测

| 验证 | 结果与证据 |
| --- | --- |
| 原生世界录制与随机回放 | 110 对象、24 骨骼、60 帧、3 段；7 个随机位置、418 个姿态节点的最大分量误差 0；截图后姿态不漂移。beforeRestartEvidence.json |
| 真人接管与交还 | 录制中接管、真人移动、交还均落入历史；接管位置误差 0，交还误差约 5.55e-17。修复了旧停止进度导致跳回和重新测量步态导致约 2.5 cm 下沉的问题。 |
| 确认骨骼实际运动 | 三个段首关键帧中，24 个骨骼的最大四元数分量变化约 0.6296，非静止姿态空测。boneMotionEvidence.json |
| 服务重启后的事实回放 | 重启后再次随机读取末帧、首帧等位置，姿态误差 0。restartEvidence.json |
| 完整编辑器录制与回看 | 实录 396 帧、约 47.19 秒；定位到 30 秒第 249 帧。回看时间 10:15，退出恢复编辑后的 18:45；scene.json SHA256 全程一致。editorRecordingEvidence.json、editorReviewEvidence.json |
| 完整编辑器一键成片 | 两机位各分为 30 秒和 17.3 秒两片，共四份素材；OpenFilm 自动完成 H.264 1280×720、473 帧、10 fps、47.3 秒 MP4，UI 显示下载入口。editorExportUI.json、editorExportProbe.json |
| 同一事实换机位再剪辑 | 110 对象 Take 的两个新机位各输出 60 帧；实际修改 OpenFilm 工程为先近景再全景，并成功重出 640×360、6 秒成片 edited.mp4。editedFilmEvidence.json、editedFilmProbe.json |
| 实时时长和缓存 | 110 对象连续运行约 60.17 秒，提交 224 帧、12 段、无遗失的已采样帧；分段共 71,793 B，随机哈希抽查 3 帧通过，读取缓存 2 段。scaleAndCrashEvidence.json |
| 录制中硬终止服务 | 35 帧已采样，其中 20 帧持久化、15 帧仍在内存；强制结束服务并重启后，旧录制追加被拒绝，恢复 20 帧、末索引 19、状态 interrupted，明确报告 15 帧未提交。crashRestartReceipt.json、scaleAndCrashEvidence.json |
| SQLite 完整性 | 实际强制重启后 integrity_check=ok；各 Take 的头部/分段存储量和三个成片任务最终状态见 storageAndJobsEvidence.json。 |

完整编辑器成片位于：

`D:/AI Stage/experiments/fullToonflow/data/workspaces/assets/2e80b52e-5207-400c-a2a7-3796f534647f/takeExportmwx49mjwdec3ee23/edited2c1bc3646c8f4eba84f547afb05e9988.mp4`

## 性能与产品边界

首轮 60 秒测试与两机位导出并发进行，实际只记录 224 帧，最大采样间隔约 9.79 秒。随后去除视频导出并发，在同一浏览器进行独立一分钟测试：320 帧、16 段、4 个随机哈希抽查通过、无未提交帧，最大间隔仍约 3.12 秒（isolatedScaleEvidence.json）。因此仅通过持久化、索引、缓存和中断恢复验证，**未通过稳定 10 fps 性能验收**。该驱动按观测间隔追赶物理模拟并渲染子步，结果不是对纯写盘吞吐的单独测量，也不能直接归因为某一个模块。时间戳保留观测间隔，成片以保持上一姿态补齐固定帧率；输出 10 fps 不能证明采集达到 10 fps。这些分钟测试也不构成小时级耐久性或内存无泄漏证明。需分别分析视口、采样、提交耗时后再验收。

录制期间固定资源层级与环境设置；资源、灯光、相机配置变化会终止录制。支持对象/骨骼/可见性变化，不是通用 GPU、粒子或刚体状态录制。现有后台任务并未全部接入历史权限入口，复杂分组接管、动态导航/角色互避/坡面楼梯、多版本迁移仍待验收。

## 2026-11-27：统一 Take 的 vork 离线出口

原 Take 回看面板新增「导出 vork 离线工程」。它复用当前节点工作区与已验证的 Take reader，导出视口实际加载的几何、标准 glTF 材质和姿态通道到 `assets/recordedTake.glb`，生成 `vorkScene.json` 和 `manifest.json`。没有运行策略或导航，也没有把早期白模重建转换器当作统一集成。

动作使用 STEP，保持实际观测姿态；GLB 的时间和变换使用 float32。机位从同一条 Take 的已记录 filmTime 解析，导出位置、四元数、焦距及与 OpenFilm 初剪相同的等分切换。原始导演输入导出为独立 WAV 和带 SHA256 的 `voiceCues`，不混入影片。入口明确标记「工程已保存，尚未渲染」；本轮从本机 CLI 运行离线渲染，没有新增公网或托管渲染入口。

动态障碍 Take `5f842251-e962-4ea2-9c72-0d42f0caf99e` 的完整编辑器实测：

- 438 个记录帧、6 个记录根、34 个节点，导出 12 个网格、7 条动画通道；10,512 个动画分量最大绝对误差 4.7683716×10⁻⁸，关键帧时间最大误差约 1.9043 微秒。这是混合位置/四元数/缩放分量误差，不是统一米制精度保证。
- 原机位 `wide` 与 `close` 在 23.5 秒切换；vork 0.6.1 工程检查通过。
- 本机 GPU 实际渲染 `vorkUnified.mp4`：H.264、1280×720、470 帧、47 秒。std/draft、4 samples、denoise on、h264_nvenc；用时 80.398 秒，包含准备和渲染，不代表 final 配置或纯 GPU 吞吐。
- 已查看 20 秒和 25 秒解码画面，几何和人物眼带存在，机位切换可见。图像分别为 `vorkBeforeCut.png`、`vorkAfterCut.png`。不作与浏览器光照或像素相同的主张。

带校准音 Take `d7046053-5b48-417a-a057-ff269db54987` 也通过完整编辑器导出与 vork 工程检查：199 源帧，独立 5 秒 WAV、0.50 秒时间锚点和 PCM 校验和一致。它不是人的语音，也不是语音理解或角色发声验收。

第一轮因焦距轨道误用内联材质路径，vork check 失败；已改用命名光学材质，重新从完整编辑器导出后通过。原失败保留在 `vorkExportFailureEvidence.json`，没有直接修改失败产物来冒充新出口通过。

当前限制：最多 3600 帧且不超过 50 万个节点姿态；地形、录制中可见性变化、非单位外部父级变换、跨记录根的骨骼引用会明确拒绝。光照与背景使用离线默认值；天气、粒子和自定义 shader 效果不复现，细节写在工程 manifest。GLB 支持骨骼导出，但本轮两个统一 Take 均无骨骼，**新出口的骨骼 Take 尚未验收**；早期独立 skeletal.glb 实验不能替代这一项。长片、统一出口 1080p、可听的语音同步和角色对白仍未完成。退出回看后已返回原现场；主线 #4 与任务代次 39 保留。

证据：`vorkRoundTripEvidence.json`、`vorkVoiceEvidence.json`、`vorkRenderEvidence.json`、`vorkRestoredEvidence.json`。交付源码为节点中的 `worldTakeVork.ts`，以及现有视口、Take 面板、工作区输出入口的集成改动。本轮 vue-tsc 与 Vite 构建通过，已安装当前完整编辑器；没有新增 vendor 测试模块或生成 Windows 安装包。

本机渲染当前导出工程：

```powershell
& 'D:/AI Stage/tools/vork/vork.exe' render 'D:/AI Stage/experiments/fullToonflow/data/workspaces/assets/2e80b52e-5207-400c-a2a7-3796f534647f/takeExportmwycdmtof3755179/vorkScene.json' --out 'D:/AI Stage/experiments/unifiedTake/vorkUnified.mp4' --profile std/draft --set samples=4
```

当前版本的 vork 为 source-available，离线出口不等于许可提供托管渲染。保持现有部署边界；公开版本继续使用 OpenFilm/浏览器作为默认出口。

## 本地服务启动

在项目根目录执行 `powershell -File scripts/startLocal.ps1`，复用或启动隔离的完整编辑器 5300 和历史/Take 服务 5311；加 `-BuildSession` 可先构建服务。已验证重复执行，也实际终止 5300 后用脚本重新启动并得到 HTTP 200（startupEvidence.json）。连接文件留在本机，未纳入报告。浏览器原生集成使用当前节点的本地连接配置，尚未做面向新用户的配置向导。

手动验证驱动位于 experiments/sessionHistory/takeSession.ts、takeFilmSession.ts、takeScaleSession.ts，实验 instrumentation 不打入交付节点。当前生产节点与服务类型检查、节点构建及完整桌面构建通过，日志在 logs/take* 和 logs/desktopNativeBuild.log。
