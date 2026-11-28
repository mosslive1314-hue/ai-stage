# AI Stage：四个项目如何连接

## 运行路径

```mermaid
flowchart LR
  browser[AI Stage 浏览器工作台] --> gateway[魔搭 HTTPS / Nginx / 专用 SSH 转发]
  gateway --> web[DGX 账号与工作区网关]
  web --> editor[Toonflow / TrumanMap 场景与动作执行]
  web --> history[AI Stage 历史 / 权限 / 快照 / Take]
  history --> qwen[Qwen 角色提案]
  sage[Sage 文本委托] --> callback[私有回调适配]
  callback --> history
  history --> feedback[执行结果 / 控制代次校验]
  feedback --> sage
  editor --> take[记录姿态与控制事件]
  take --> openfilm[OpenFilm 成片任务 / MP4]
  take --> vork[vork 离线工程导出]
```

| 项目 | 复用能力 | AI Stage 中的连接代码 |
| --- | --- | --- |
| Toonflow / TrumanMap | 场景、资产、渲染、动作与工作区 | `sceneStudio.vue`、`stageWorkspace.vue`、`worldActorAction.ts`、Web 的 `pages/stage/index.vue` |
| Sage-Interaction | 原生模型及任务委托 | `src/sageDelegation.ts`、`deploy/spark/nodeBridge.py`、`startNodeSage.sh`；委托回到受权历史入口，而非直接写世界 |
| OpenFilm | 多机位工程到 MP4 | `worldTakeExport.ts` → `src/filmJobs.ts` → `deploy/spark/renderFilm.mjs`；使用公开 render 模块，浏览器逐帧路径避免已记录的绿屏 |
| vork | 电影工程离线出口 | `worldTakeVork.ts` 导出已加载几何、姿态、机位与时间标记；用户在本地用 vork 渲染，不提供线上托管渲染 |

Qwen3-4B-Instruct-2507 是部署的后台推理模型，不是第五套编辑器。模型读取角色获准的观察和状态，只提出 walk / look / wait 等限定意图；规则校验、实际执行和结果反馈由 AI Stage 完成。接管、恢复、分支和任务代次共同拒绝旧许可，提案与实际结果分开记录。

## 持久化边界

项目场景、稳定 ID、快照、角色历史、分支及 Take 各自有明确格式；账号工作区限定可访问路径，历史绑定账号、目录、节点与会话。魔搭入口不存创作数据，重部署后重新连接同一 DGX。当前为单实例账号隔离，未验证长期并发编辑、跨版本迁移或完整沙箱。

## 演示必须区分的内容

静态片场 MP4 只能证明录制与输出。真实角色行动、状态改变后的重新决策与接管隔离，必须显示实际执行反馈或引用相应运行记录。Sage 上游的实时多模态能力不代表 AI Stage 已集成实时双工或角色语音；vork 离线导出不代表线上渲染。
