# 魔搭创空间接入准备与私有验证

日期：2026-11-28。实际创空间已创建并以“仅公开体验”模式运行；真实 HTTPS 嵌入登录、原有片场、接管/交还及 22 帧短 Take 保存和回看已通过。MP4 已生成并保存到本地：5.9 秒、720p H.264、59 帧全部解码、两个机位画面正常。原生浏览器下载已由实际文件和下载记录核验；公开入口已开放，比赛提交尚未完成。

## 实际平台部署（最新）

入口：https://modelscope.cn/studios/Moss614/AIStage 。平台已从提交 f05200b4 成功构建并运行，免费 CPU 接入原 DGX。实际浏览器使用用户已登录的 Tabbit；原有账号 stageOwner 成功进入 nodeStage，六对象场景正常加载。此前关于尚未创建、Chrome 登录及 Tabbit 超时的描述属于早期准备记录，以本段和新证据为准。

首次上线出现 12 个静态资源 502；现将同版公开 assets 与许可证放入接入容器，gzip 预压缩，私有节点脚本、工作区、账号和历史仍经过 DGX 认证。平台重写 Host 的问题通过固定 AI_STAGE_PUBLIC_HOST 修复，保留浏览器原始 Origin 校验。部署包现含 6 个文件，由 scripts/buildStudio.ps1 生成。大资源加载仍有延迟，不能宣称性能问题已全部解决。

实际平台证据：studioFixDeploymentEvidence.json、httpsLoginEvidence.json；后续完整流程以 httpsWorkflowEvidence.json 为准。当前为仅公开体验空间，尚未提交比赛。

## 官方要求与部署选择

已读取[比赛官网](https://modelscope.cn/active/AIstudio)及其实际内容页、[官方部署教程](https://modelscope.cn/posts/434564)、[Docker 文档](https://modelscope.cn/docs/studios/docker)。比赛要求提交魔搭创空间可访问的作品；工具/Agent 方向要求提供单台 DGX 的核心推理与相关服务部署方案。官网当前作品提交截止为 12 月 1 日 18:00。

官方 Docker 入口为 `https://www.modelscope.cn/studios/create`，要求本人账号先绑定阿里云并完成实名认证，容器监听 `0.0.0.0:7860`，不使用保留端口 8080。平台提供 HTTPS 创空间入口，无需先购买自有域名。选择免费 CPU 接入容器，已验证的完整工作台、历史、角色、模型、Sage 和 OpenFilm 继续运行于原 DGX。

访问路径：浏览器 → 魔搭 HTTPS 创空间 → Nginx → 固定 SSH 隧道 → DGX loopback 工作台。浏览器直接加载真实 AI Stage，不是静态截图或外链介绍页。此部署拓扑的实际平台可用性、访问规则和比赛验收仍需完成，不能仅凭方案或私有容器运行宣称已通过。

## 已实际完成

- 修复旧成片链接：真实界面重新导出已有短 Take 后，链接正常；退出回看并换选 Take，链接与旧提示消失，旧 Blob URL 已释放；新建录制不显示旧下载链接，73 帧 Take 正常保存。节点类型检查、构建、部署脚本哈希一致。证据在 `../remotePerformance/downloadLinkEvidence.json`。
- 新增 `deploy/modelscope/` 接入文件，并生成含公开资源的 6 个部署文件的 `deliverables/modelscopeGateway.zip`，不包含密钥、账号、项目数据或模型权重。
- 在 DGX 从 Alpine 3.24.4 实际构建 ARM64 接入镜像，镜像 ID `sha256:49a6b7070e586c528a4067b59ed40110aa63d28a509f84c1d5afef098257f993`；Nginx 实际版本 1.30.8。以非 root 用户 stage、256 MB 内存与 0.5 CPU 上限运行，仅映射 DGX `127.0.0.1:17860`。首次 Nginx 校验因默认临时目录权限失败，修复到 /tmp 并再次构建后通过，没有改用 root 绕开权限。
- 使用单独新生成的转发密钥，主机公钥沿用已核验记录。该密钥命令执行返回 1 且无命令输出；连接历史服务 5311 被 SSH 拒绝。转发目的地仅允许工作台 10888，远程监听限制为已被工作台占用的 loopback 10888；没有修改全局 sshd 配置，不宣称全局禁止了远程转发。
- 容器经实际 SSH 到工作台：首页 200，匿名节点 401，本人登录及历史 200，跨账号与跨来源历史 403。节点脚本哈希与修复版一致；返回会话 Cookie 包含 Secure、HttpOnly、SameSite=None。该轮仅检查响应属性；后续真实平台嵌入登录已通过，见最新段落。
- 容器重启后重新连接，节点仍为主线版本 16、代次 9，无未完成恢复。工作台应用在部署修复版时进行一次空闲重启，账号、历史、Take 保留。接入容器重启没有推进世界代次。
- 私有验证容器现已停止，两条临时验证隧道已关闭；镜像、源文件及证据保留。原工作台私有访问隧道保留。原本机模型/Sage 隧道曾失联，已重新建立，未重启 GPU 容器；原世界版本 7、代次 43、主线 #4 保留。

## 尚缺的步骤

成片、原生下载和入口重启保留均已通过；独立评审账号及隔离片场已准备，继续整理源码、操作说明、演示视频与比赛提交资料。平台已经完成实际构建、SSH 连通和嵌入 Cookie 登录；不能再将这些列为尚未开始。浏览器自动化未捕获到下载事件；后续在 Tabbit 下载记录中找到完成项，实际文件 D:/downlod/takeEdited.mp4 的哈希与已解码影片完全一致，因此原生下载已通过。

完整源码公开、创作手记、演示视频、最终比赛表单与其他既有未完成能力，继续以项目进度记录为准。此 ZIP 仅是创空间接入部署包，不是完整参赛源码包。

成片与画面证据：httpsFilm.mp4、httpsFilmProbe.json、httpsFilmVisualEvidence.json、httpsCamera1.png、httpsCamera2.png。实际点击下载未捕获自动化事件，随后读取真实下载链接的 Blob 保存并检查；后续已通过实际下载记录和落盘文件补齐原生下载验收，见 nativeDownloadEvidence.json。22 个源记录帧覆盖约 5.73 秒，输出插值为 10 fps，不代表源录制稳定达到 10 fps。原本机代次 43、版本 7、主线 #4 保留，见 originalLocalAfterHttps.json。

## 2026-11-28 下载、入口重启与评审账号

- Tabbit 原生下载已完成：169045 字节，SHA-256 21fa5a4eb13dd04bb23f7c26c98ae7c764331fc68b62becada753fdc5192772b，与已检查影片一致。
- 平台对当前无变化文件/配置重新部署后：节点代次 9、版本 19、Take 22 帧和成片哈希保留；没有重启 DGX 后端或 GPU 容器。见 platformRestartEvidence.json。
- 新建普通账号 stageReviewer，关闭公开注册；只能访问独立工作区 reviewStage，读取原账号场景和管理接口均返回 403。复用原有六对象场景文件，未复制原历史或密钥；独立会话 stage_b248751d-c15d-4e01-b5de-6849f0db36bd 已保存首检查点，代次 0、版本 1。首次拷贝入口文件名不符合固定约定，已修正；生成的空片场另存保留。
- 平台已切到“仅公开体验”，不等于公开完整源码。无 Cookie / Authorization / studio_token 的外部首页返回 200，匿名节点仍为 401。账号凭据只保存在 private 文件中，不写入公共说明或审阅包。

公开访问的验证边界：已核对平台“仅公开体验”、无 Cookie 的 HTTP 响应，以及原 Tabbit 中退出 AI Stage 后的登录流程。Tabbit 禁止创建隔离浏览器上下文，因此未登录魔搭的全新访客浏览器还不能标为已通过；这与原生下载、工作台账号隔离及入口重启已通过分别记录。
