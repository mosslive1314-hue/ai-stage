import { existsSync, readFileSync, writeFileSync, renameSync, mkdirSync, realpathSync } from "node:fs";
import { dirname, resolve, relative, isAbsolute, sep } from "node:path";
import { randomUUID } from "node:crypto";

type Binding = { sessionId: string; scene: string; directory: string; nodeId: string; ownerId?: string };
type GatewayRequest = { body: any; headers: Record<string, string | string[] | undefined>; socket: { remoteAddress?: string }; res?: { locals: { multiTenantWeb?: boolean; multiTenantUser?: { id: string; role: string } } } };
type GatewayResponse = { status(code: number): GatewayResponse; json(value: unknown): unknown; set(name: string, value: string): GatewayResponse };
type GatewayOptions = { data: string; roots: string[]; authenticatedWeb?: boolean; resolveFile: (request: any, directory: string, path: string) => Promise<{ directory: string; path: string }>; writeFile: (path: string, text: string) => Promise<void> };

/** The remote entry uses the host's SQL Web identity and workspace resolver on every request. */
export function registerStageGateway(app: { post(path: string, handler: (req: GatewayRequest, res: GatewayResponse) => Promise<unknown>): unknown }, options: GatewayOptions) {
  mkdirSync(options.data, { recursive: true });
  const registryPath = resolve(options.data, "stageProjects.json"), roots = options.roots.map(path => realpathSync(path));
  const bindings: Binding[] = existsSync(registryPath) ? JSON.parse(readFileSync(registryPath, "utf8")) : [];
  if (!Array.isArray(bindings) || bindings.some(item => !item || !/^stage_[a-f0-9-]{36}$/.test(item.sessionId) || typeof item.scene !== "string" || typeof item.directory !== "string" || !/^[a-f0-9-]{36}$/.test(item.nodeId))) throw new Error("AI Stage 项目连接登记损坏，拒绝启动网关");
  let setupQueue = Promise.resolve();
  const fail = (message: string, status = 400) => Object.assign(new Error(message), { status });
  const equalPath = (a: string, b: string) => process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b;
  function local(request: GatewayRequest) {
    const host = request.headers.host, origin = request.headers.origin;
    if (options.authenticatedWeb) {
      const user = request.res?.locals.multiTenantUser;
      if (!request.res?.locals.multiTenantWeb || !user || user.role !== "user") throw fail("请使用已授权的创作账号登录", 401);
      let source: URL;
      try { source = new URL(typeof origin === "string" ? origin : ""); } catch { throw fail("片场请求来源无效", 403); }
      if (!["http:", "https:"].includes(source.protocol) || source.host !== host || request.headers["x-toonflow-workspace"] !== "1") throw fail("只接受同源工作台请求", 403);
      return;
    }
    if (!["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(request.socket.remoteAddress ?? "") || typeof host !== "string" || !/^(127\.0\.0\.1|localhost):5300$/.test(host) || origin !== `http://${host}` || request.headers["x-toonflow-workspace"] !== "1") throw fail("片场配置网关仅接受本机同源工作台请求", 403);
  }
  function owner(request: GatewayRequest) { return options.authenticatedWeb ? request.res!.locals.multiTenantUser!.id : undefined; }
  function historyConfig() {
    const config = JSON.parse(readFileSync(resolve(options.data, "connection.json"), "utf8"));
    const url = new URL(config.url);
    if (url.protocol !== "http:" || url.hostname !== "127.0.0.1" || url.username || url.password || url.search || url.hash || !/^[a-f0-9]{64}$/.test(config.token)) throw fail("服务端历史连接配置无效", 503);
    return { url: url.origin + "/api/history", token: config.token };
  }
  async function forward(body: unknown, timeout = 120000) {
    const config = historyConfig();
    try { return await fetch(config.url, { method: "POST", headers: { authorization: `Bearer ${config.token}`, "content-type": "application/json", connection: "close" }, body: JSON.stringify(body), signal: AbortSignal.timeout(timeout) }); }
    catch { throw fail("历史服务连接失败，请启动 AI Stage 本地服务后重新检查", 503); }
  }
  async function scene(request: GatewayRequest, input = request.body ?? {}) {
    const { directory, nodeId } = input;
    if (typeof directory !== "string" || directory.length > 4096 || typeof nodeId !== "string" || !/^[a-f0-9-]{36}$/.test(nodeId)) throw fail("片场目录或节点 ID 无效");
    const file = await options.resolveFile(request, directory, `assets/${nodeId}/scene.json`);
    if (!roots.some(root => { const part = relative(root, file.path); return part !== ".." && !part.startsWith(`..${sep}`) && !isAbsolute(part); })) throw fail("请选择 AI Stage 允许的片场根目录下的文件夹", 403);
    if (!existsSync(file.path)) throw fail("请先保存场景，再建立片场连接", 409);
    return { ...file, nodeId };
  }
  function route(path: string, handler: (req: GatewayRequest, res: GatewayResponse) => Promise<unknown>) {
    app.post(path, async (req, res) => {
      res.set("Cache-Control", "no-store");
      try { local(req); return await handler(req, res); }
      catch (error) { const e = error as Error & { status?: number }; return res.status(e.status ?? 400).json({ error: e.message }); }
    });
  }
  route("/api/stage/setup", async (req, res) => {
    const file = await scene(req), path = resolve(dirname(file.path), "worldHistoryConnection.json");
    const task = setupQueue.then(async () => {
      let previous: any;
      if (existsSync(path)) {
        let old: any;
        try { old = JSON.parse(readFileSync(path, "utf8")); } catch { throw fail("片场连接文件无法读取，原文件未修改", 409); }
        if (old.url !== "/api/stage/history") {
          if (options.authenticatedWeb) throw fail("远程片场不能使用旧式本机连接，请显式导入场景内容建立新片场", 409);
          return { connected: true, legacy: true, message: "保留该片场原有连接" };
        }
        previous = old;
      }
      let binding = bindings.find(item => equalPath(item.scene, file.path));
      if (binding && binding.ownerId !== owner(req)) throw fail("此片场登记不属于当前账号", 403);
      if (!binding) {
        if (previous && !bindings.some(item => item.sessionId === previous.sessionId)) throw fail("原片场的服务端登记缺失，请恢复连接登记；原历史和文件未修改", 409);
        binding = { sessionId: `stage_${randomUUID()}`, scene: file.path, directory: file.directory, nodeId: file.nodeId, ...(owner(req) ? { ownerId: owner(req) } : {}) };
        const next = [...bindings, binding], temp = registryPath + ".tmp";
        writeFileSync(temp, JSON.stringify(next), { mode: 0o600 }); renameSync(temp, registryPath); bindings.push(binding);
      }
      await options.writeFile(path, JSON.stringify({ url: "/api/stage/history", sessionId: binding.sessionId, directory: binding.directory, nodeId: binding.nodeId }));
      return { connected: true, legacy: false, sessionId: binding.sessionId, message: "已建立此片场的独立连接；首次使用请保存一个检查点" };
    });
    setupQueue = task.then(() => {}, () => {});
    return res.json(await task);
  });
  const operations = new Set(["status", "authority", "checkpoint", "initialize", "save", "fork", "prepareRestore", "commitRestore", "abortRestore", "lease", "validateLease", "actorPlan", "actorPrepare", "actorFinish", "sagePlan", "sageResult", "sageCancel", "command", "history", "takeStart", "takeList", "takeInfo", "takeAppend", "takeStop", "takeChunk", "takeAttachVoice", "takeVoice", "filmStart", "filmStatus", "filmCancel"]);
  route("/api/stage/history", async (req, res) => {
    const body = req.body, file = await scene(req, { directory: body.projectDirectory, nodeId: body.projectNodeId });
    const binding = bindings.find(item => item.sessionId === body.sessionId && equalPath(item.scene, file.path) && item.nodeId === file.nodeId && item.ownerId === owner(req));
    if (!binding) throw fail("此历史会话不属于当前片场，请重新建立连接", 403);
    if (!operations.has(body.op) && !["dialogueState", "dialogueProfile", "dialoguePlan", "dialogueCommit", "dialogueSpeak"].includes(body.op)) throw fail("不支持的片场操作");
    if (body.op === "filmStart") {
      if (typeof body.directory !== "string") throw fail("影片目录无效");
      const output = await options.resolveFile(req, body.directory, "manifest.json");
      const part = relative(binding.directory, output.path);
      if (part === ".." || part.startsWith(`..${sep}`) || isAbsolute(part)) throw fail("影片输出必须位于当前片场内", 403);
    }
    const { projectDirectory: _directory, projectNodeId: _nodeId, ...input } = body;
    const response = await forward({ ...input, sessionId: binding.sessionId });
    return res.status(response.status).json(await response.json());
  });
  route("/api/stage/services", async (_req, res) => {
    try {
      const response = await forward({ op: "services", sessionId: "serviceProbe", requestId: randomUUID() }, 10000);
      return res.status(response.status).json(await response.json());
    } catch { return res.status(503).json({ error: "历史服务未连接，请运行项目启动脚本后重新检查", history: { ready: false } }); }
  });
}
