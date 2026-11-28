---
title: AI Stage
sdk: docker
app_port: 7860
---

# AI Stage 创空间入口

这是完整 AI Stage 工作台的创空间接入容器。浏览器加载实际工作台并调用同源接口；SSH 隧道将流量送到本人 DGX 的 loopback 10888。场景、账号、历史、Take、Sage、模型和成片仍在同一台 DGX，不在创空间中复制另一套世界或上传模型权重。

依据 [比赛官网](https://modelscope.cn/active/AIstudio)、[官方入门教程](https://modelscope.cn/posts/434564) 与 [Docker 创空间文档](https://modelscope.cn/docs/studios/docker)，采用 Docker 创空间，由平台提供 HTTPS 访问入口，容器只监听 `0.0.0.0:7860`。不需要购买自己的域名，不使用 8080 或把 DGX 原始模型接口开放到公网。这一接入方式仍需在实际创空间运行后验收，准备文件不等于部署成功。

## 运行配置

在创空间设置中配置以下运行时变量；密钥不能放进 Git、Dockerfile、镜像构建参数或 README。

| 变量 | 内容 | 保存位置 |
| --- | --- | --- |
| AI_STAGE_SSH_HOST | 本人节点 SSH 主机地址 | 运行时变量 |
| AI_STAGE_SSH_PORT | 节点 SSH 端口 | 运行时变量 |
| AI_STAGE_SSH_USER | 节点转发账号 | 运行时变量 |
| AI_STAGE_SSH_KEY_B64 | 专用、无口令私钥的 Base64 | 密文管理 |
| AI_STAGE_SSH_KNOWN_HOSTS | 已核验的 SSH 主机公钥记录，包含非默认端口 | 运行时变量 |
| AI_STAGE_PUBLIC_HOST | 平台分配的应用域名，例如 `moss614-aistage.ms.show` | 运行时变量 |

专用 SSH 公钥应由节点管理员限制到工作台目的地，例如 authorized_keys 的 `restrict,port-forwarding,permitopen="127.0.0.1:10888",command="/usr/bin/false"`；不能上传日常 SSH 私钥或节点密码。该示例限制本地转发目的地并禁止命令执行；远程转发的完全禁用应由该专用账号的 sshd `AllowTcpForwarding local` 策略落实，不能宣称仅靠 permitopen 已禁止全部远程转发。

平台保留的 Authorization 不传给应用，登录继续使用原账号 Cookie。入口为嵌入式 HTTPS 场景设置创作会话 Cookie 的 Secure、HttpOnly、SameSite=None；后端原有同源检查和逐项目权限保留。实际平台的跨站 Cookie 限制、登录、上传、资源压缩、断线重连与下载必须验收，不能把普通 HTTP 代理探测当成全部通过。

## 创建与验收

1. 在本人魔搭账号中完成阿里云绑定及实名认证；这是 Docker 创空间的官方前置条件。创建私有编程式创空间，框架选 Docker，使用免费 CPU 资源，不启用付费 GPU。
2. 先运行 `scripts/buildStudio.ps1`，从已构建的远程发布物准备公开 Web 资源与许可证归档。上传本目录的 Dockerfile、nginx.conf、startGateway.sh、publicAssets.tar.gz、.dockerignore 和此 README，配置上述运行时变量后部署。凭据只在运行时注入。
3. 确认构建成功、运行中，打开平台给出的 HTTPS 创空间地址。登录并进入原片场，核对角色、历史及 Take；实际执行一次短录制和下载，检查未登录/跨账号拒绝、HTTPS 嵌入登录及容器重启后重连。
4. 私有验收通过后再开放体验、发放独立体验账号与提交比赛链接。创空间账号配置、实际 HTTPS 访问、公开发布和比赛提交尚未完成。

该容器不保存创作数据；数据保存在 DGX 既有数据目录。DGX 借用期结束、隧道不可达或平台休眠时，体验会受影响。长期托管和空白机器完整复现仍需单独完成。

公开且带构建哈希的 `/assets/` 资源由创空间直接提供，减少首屏并发通过 SSH 的负担；账号、节点插件、工作区与历史接口继续走原服务鉴权。`AI_STAGE_PUBLIC_HOST` 固定后端收到的外部 Host，避免平台内部 fcapp.run 域名破坏原有同源检查；不按任意请求 Origin 改写 Host。
