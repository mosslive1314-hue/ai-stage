# DGX Spark 部署记录

更新：2026-11-28。此目录不含登录密码、模型 API 密钥或节点使用手册链接。创作手记与比赛投稿已提交，投稿状态为待审核。

## 公开体验入口

公开体验首页使用 `experienceEntry.html`，保留原工作台为 `/workbench.html`。构建远程发布物后，在节点显式执行 `python3 <release>/installExperience.py <release> <webData/web>` 安装。该操作只更新静态入口，不修改账号、数据库、项目或接口权限。再次部署新 Web 产物后需要重新执行安装。

该安装明确将 `private/reviewerProvision.json` 中的普通账号 `stageReviewer` 用于公开共享体验，其登录凭据会嵌入公开首页；它不再是私密评审账号。脚本拒绝其他账号。不要使用管理或个人账号，不要把生成后的首页或运行时凭据收入源码包。访客点击按钮后走原登录接口与会话校验，已有个人会话不会被替换。此方式是共享示例片场，并非每位访客独立沙箱；注册策略仍保持关闭。

2026-11-27 后续：独立 AI Stage 工作台已在同一 DGX 的 loopback 10888 部署，复用 SQL 账号、Cookie 和账号目录授权，通过 SSH 私有入口访问。真实模型行动、Take 录制/部分回看和应用重启持久化已验收；详情及运行说明见 `experiments/remoteWorkbench/README.md`。该工作台没有接管现有 Sage 回调，远程 OpenFilm 渲染尚未安装；不能把原本机服务的通过结果算作这个新部署已完成。

同日下一轮：节点已新增独立 Sage 网关/工作进程，使用独立凭据与 Unix 回调到节点世界，实际 look 结果已交还原生 Sage。OpenFilm 固定 ARM64 运行时与浏览器路径已输出并验证 4.3 秒双机位短片；原本机 Sage 不改配。最新结果、录制末帧修复及 H.264/偏绿兼容说明见 `experiments/nodeOutput/README.md`，上段未安装状态已由此更新。仍不是公网发布或空白节点全栈复现。

## 当前实际运行

- Ubuntu 24.04.3 / aarch64 / NVIDIA GB10，驱动 580.82.09；独立目录 `~/ai-stage`。原有 MiniCPM 服务未停止或改配。
- Sage 固定到 `d3bc2703e0e7f4ec357fc3c73153dd9e9332f9d3`，仅检出 demo；27 个推理文件共 19,991,474,289 字节，全部通过清单 SHA256。排除约 32 GiB 的训练优化器 `resume/*`。
- `ai-stage-sage-native` 复用缓存 ARM64 镜像 `fish-speech-server:latest`，镜像 ID `sha256:846768d739602a7f83734e7c8101f16e4344d7ea5179b22caa7760e206dc176f`。默认应用入口被覆盖，没有启动 FishSpeech。独立 Sage 虚拟环境使用该镜像的 Torch 2.8.0+cu129 / torchaudio 2.8.0，保留 Sage 原指定 Torch 主版本；依赖版本见 `nativeRuntimeRequirements.txt`。
- Sage 的 CUDA BF16、音频处理、完整权重加载、委托和原生 TTS 均经过真实请求。模型加载时 CUDA 已分配约 20.8 GiB，预初始化约 29 秒。
- `ai-stage-reasoner` 使用官方 ARM64 `nvcr.io/nvidia/vllm:26.02-py3`，实际运行 Qwen3-4B-Instruct-2507，模型名 `ai-stage-reasoner`，BF16、上下文 4096、并发序列 2、eager 模式。
- 两容器共享网络命名空间，后台地址 `127.0.0.1:19320/v1`。本机集成经 SSH 私有隧道访问；密钥仅在服务端私有配置，没有写入前端或提交材料。
- Sage 容器内 18080 映射到节点 **127.0.0.1:18081**；本机隧道 15381 的 `/api/health` 实测 ready。没有把原始模型或管理接口开放到公网自定义服务端口。

缓存镜像继承的健康检查仍指向原 FishSpeech 地址，Docker unhealthy 标签不代表 Sage `/api/health` 结果。当前依赖仍有未使用的 Triton/音频工具包检查冲突；通过的是这里列明的 eager/SDPA 推理路径，不是所有可选功能。

## 验收结果

| 检查 | 真实结果 |
| --- | --- |
| Qwen API 与 Sage 要求的 JSON Schema | 通过，首次约 3.7 秒；`experiments/sparkDeployment/backend-probe.json` |
| Sage 文本→委托→后台结果→原生语音 | 通过传输与语音链路：任务 ID 匹配，9 段音频、234240 个有限浮点采样；`sage-probe.json` |
| 上述算术正确性 | **失败**：模型回答 824676，正确值 866525。原始结果和 `sage-probe-evaluation.json` 保留，没有换简单问题掩盖失败 |
| AI Stage 角色观察→Qwen 合法意图 | 已接入，详见 `experiments/actorIntegration/README.md`；提案不等于执行 |
| Sage 委托直接驱动世界 | 已通过原编辑器单角色单次文本委托；实际 look 执行后测量朝向误差约 0.096°，反馈完整返回 Sage；执行前接管和权限边界通过 |
| 麦克风、ASR、视觉 | 未完成 |
| 角色实际行动、现场结果校验与再决策 | 单步、Sage 单次委托和有上限多角色串行调度通过；多角色接管/恢复/重新启动已验证。自然语言条件目标存在动作与理由矛盾的真实失败；并行/长期调度未完成 |
| 从空白 DGX 一键复现、公网创空间 | 未完成 |

参考 WAV 来自节点既有官方 MiniCPM 示例，仅用于私有链路测试，没有作为用户产品音色播放。用户指定 MOSS Live 时，产品必须使用指定音色，不能把这次参考音当作替代。

## 源码适配和运行入口

`sageSdpa.patch` 去掉启动器对外部 FlashAttention 的强制安装检查；原生模型本来使用 SDPA，已通过真实推理。`sageGatewayBind.patch` 添加网关监听配置，默认仍为 loopback；当前仅容器内使用 0.0.0.0，宿主发布限制为 loopback。权重没有修改。

- `downloadSage.sh`、`verifyModel.py`：推理文件下载与完整性校验。
- `nativeRuntimeRequirements.txt`：已验证缓存环境的依赖记录，**不是空白节点构建成功的证明**。
- `startReasoner.sh`：私有后台模型启动；已有容器时拒绝覆盖。
- `startSage.sh`：在已准备的 native 容器中启动 Sage，已有进程时复用；启动返回不代表 ready，应读取 `/api/health`。
- `probeBackend.py`、`probeSage.py`：真实链路手动验证；语义错误不得算成功。
- `pipIpv4.py`：仅当前 pip 进程使用 IPv4，未改全机 DNS、防火墙或安全设置。

`prepareSageCu128.sh`、`downloadWheels.sh`、`fetchWheel.py` 是早期 CUDA 12.8 / Torch 2.9.1 尝试记录，**不是当前通过验收的安装路径**。旧 `ai-stage-sage` 容器不承担当前推理。

本机直传和临时 TLS 传输曾失败，临时接收器、端口与凭据已清理。下一步复用现有编辑器的动作编译、历史控制权及 Take，不新增另一套片场，不做 Windows 安装包。公开交付前仍需补可公开获取的干净基础镜像和完整部署复现。

## 私有世界委托模式

本轮在已有环境实际运行，不代表空白节点一键安装。现有本地服务 5311 承担世界回调；远端只运行标准库 relay，不增加公网端口。

1. 本地私有 `experiments/sessionHistory/data/sageConnection.json` 配置 `url` 为 `ws://127.0.0.1:15381/ws`，并配置独立随机 64 位十六进制 `callbackToken`。不要使用或外传历史服务 token。远端仅本人可读的 `runtime/worldBridge.env` 使用 `SAGE_BACKEND_API_KEY=<callbackToken>`；这两个文件不进入源码包。
2. 保持原 Sage 正向隧道 15381→节点 loopback18081。额外 SSH 参数为 `-R /home/Developer/ai-stage/runtime/worldBridge.sock:127.0.0.1:5311`。socket 仅在私有运行目录存在，通过容器原有 `/workspace` 挂载访问。已有连接时复用，避免重复绑定；失联后先确认旧进程退出再重连。
3. 将 `worldBridge.py` 放入远端 `runtime/`；用 `docker exec --detach ai-stage-sage-native /workspace/sage-native-venv/bin/python /workspace/runtime/worldBridge.py` 启动。它只监听容器 `127.0.0.1:19321`，只转发 `/v1/models` 与 `/v1/chat/completions`，不打印请求内容或凭据。
4. Sage 停止后使用 `AI_STAGE_SAGE_WORLD_TASKS=1 bash runtime/startSage.sh` 启动世界委托模式。已有 Sage 时脚本只复用，不会热切换模式；变更模式需先结束本人 Sage launcher，并等它退出自己创建的子进程。Qwen 与既有 MiniCPM 服务保持运行。
5. `/api/health` 的 backend model 应为 `ai-stage-world-executor`，并等待原生 worker ready。该名字标识世界执行回调适配器；真正角色推理由原有 Qwen 私有配置承担。
6. 原编辑器“历史”中选择自动控制的角色、填写目标（本模式限 700 字），点击“通过 Sage 委托执行一步”。成功提示必须是“实际执行结果已交还 Sage”。原生音频被丢弃；不将本轮参考音色播放为 MOSS Live。

不设置世界任务开关时，`startSage.sh` 仍使用原私有 Qwen 后台。回调桥与历史 API 使用分开的凭据；公网自定义服务端口没有开放原始模型或世界管理接口。原始单步、接管和回调权限证据见 `experiments/actorIntegration/sage*Evidence.json`。
