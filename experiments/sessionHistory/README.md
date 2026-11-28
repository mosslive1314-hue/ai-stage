# 历史与世界快照联动

2026-11-26。本轮完成本地单一权威进程、SQLite 历史事务与完整 Toonflow 编辑器的联动。LLM 不在本轮范围内。

## 运行与入口

服务源码：`D:/AI Stage/src/historyStore.ts`、`src/server.ts`。构建：`tools/bun143/bun.exe run scripts/buildSession.ts`。启动时设置 `AI_STAGE_DATA` 为本地数据目录，再运行 `build/session/server.js`；仅监听 127.0.0.1:5311。当前隔离数据在本目录 `data/`。

完整编辑器：http://127.0.0.1:5300 → 白模预演 → workspaces → 顶部「历史」。节点通过自身工作区的 `worldHistoryConnection.json` 连接会话服务；该文件含短范围本地服务访问凭据，不应放入交付压缩包或公开日志。当前连接已经为本项目的隔离节点配置好，尚未制作通用安装/配置向导。

历史面板可建立会话、保存检查点、从旧检查点分支、恢复分支、按角色查看观察、真人接管/交还规则控制。接管会停用该角色当前启用的独立动线；原来暂停的动线不会被误启用。交还时只恢复接管时暂停的动线，原生 stoppedProgress 继续用于续接。

## 协议

每次成功写入在同一个 SQLite 事务中提交事件、完整世界快照、owner/epoch、分支头和幂等请求回执。每份检查点都有校验和，世界快照另外沿用 v1 SHA-256 与原生读取校验。数据库启用 WAL、synchronous=FULL。

子分支以父分支检查点序号为上界继承历史，本地序号从 fork_seq+1 开始。角色知识视图在指定检查点的历史中按 observers 过滤；不会包含父线分叉后的事件。该过滤是创作系统中的观察边界，不是多租户安全隔离。

任务持有签名租约，绑定服务进程、会话代次、分支、修订、角色、owner/epoch 和有效期。写入前重新检查；同一 request ID、相同内容返回原提交回执，不重复推进。相同 ID 不同内容拒绝。

恢复采用 prepare / commit / abort：prepare 提升代次并禁止写入；视口成功应用目标后才 commit。资源应用失败时回滚视口并 abort。进程启动提升会话代次、取消未提交恢复，新进程不承认旧签名。旧检查点不能直接覆盖分支后续历史，必须先分支。

SQLite 是已提交历史的权威存储；普通 scene.json 是编辑器投影，GPU 视口与数据库不可能共享 SQLite 事务。浏览器/网络在恢复过程中中断时，需要重新连接并恢复数据库中已提交的检查点。未完成恢复有明确取消入口，不能假装已经原子提交了 GPU 状态。

## 实际验证

- `browserEvidence.json`：110 对象、9 个受控对象；真实原生视口在分支恢复时位置误差 0，分支推进后恢复主线误差 0。私有观察隔离、父线未来事件排除、分支序号 [0,1,2,3,4]、重复请求只提交一次、请求 ID 冲突拒绝、恢复中拒绝任务、旧 owner/epoch 和旧代次拒绝全部通过。
- `restartReceipt.json` / `browserEvidence.json`：实际关闭历史服务旧进程并启动新进程；未完成恢复取消、已提交主线保留、旧任务/旧恢复凭据拒绝、新进程命令提交通过。
- `crashEvidence.json`：子进程在 BEGIN IMMEDIATE 后更新代次、写入事件，再在提交前被终止；代次不变、未提交行 0、PRAGMA integrity_check=ok。
- `editorEvidence.json`：完整编辑器保存的主线真人/epoch1/动线停用，与分支规则/epoch2/动线恢复并存。
- `editorRestoreEvidence.json`：编辑器恢复主线后仍为真人/epoch1，分支续演的 transfer 没有进入主线。
- 原生节点 `historyNodeTypecheck.log`、`historyNodeBuild.log` 与服务 `sessionTypecheck.log` 均通过。

## 当前边界

限定本地单一服务进程；不是多机事务或多租户产品。新任务入口已经有代次/分支/epoch 检查，未把 Toonflow 每个已有后台任务改造为受此服务管理。LLM 接入时仍需统一走此入口，不能绕过它直接写世界。

独立角色动线已接入接管/交还；复杂分组动线、全面后台任务取消、长期存档规模和通用配置向导仍需后续验收。当前检查点为完整世界副本，存储体积优化留给后续 Take 分段与规模工作，不宣称无限历史规模。
