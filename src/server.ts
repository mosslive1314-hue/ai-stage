import { mkdirSync, readFileSync, writeFileSync, renameSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { HistoryStore, HistoryError } from "./historyStore";
import { TakeStore } from "./takeStore";
import { FilmJobs } from "./filmJobs";
import { ActorPlanner } from "./actorPlanner";
import { DialoguePlanner } from "./dialoguePlanner";
import { SageDelegation } from "./sageDelegation";
import { readWorldSnapshot } from "../vendor/Toonflow-app-master/packages/nodes/trumanMap/src/worldSnapshot";
import { readServiceStatus } from "./serviceStatus";

const directory = resolve(process.env.AI_STAGE_DATA ?? "data/sessionHistory");
mkdirSync(directory, { recursive: true });
const configPath = resolve(directory, "connection.json");
const config = existsSync(configPath) ? JSON.parse(readFileSync(configPath, "utf8")) : { url: "http://127.0.0.1:5311", token: randomBytes(32).toString("hex") };
if (!existsSync(configPath)) { writeFileSync(configPath + ".tmp", JSON.stringify(config), { flag: "wx", mode: 0o600 }); renameSync(configPath + ".tmp", configPath); }
let store: HistoryStore;
let takes: TakeStore;
let films: FilmJobs;
let actors: ActorPlanner;
let dialogue: DialoguePlanner;
let sage: SageDelegation;
const origins = new Set(["http://127.0.0.1:5300", "http://127.0.0.1:5198"]);
const server = Bun.serve({
  hostname: "127.0.0.1", port: Number(new URL(config.url).port), maxRequestBodySize: 100 * 1024 * 1024,
  async fetch(request) {
    const origin = request.headers.get("origin"), headers: Record<string, string> = { "content-type": "application/json", "cache-control": "no-store", "vary": "Origin" };
    const reply = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers });
    if (origin && !origins.has(origin)) return reply({ error: "不允许的请求来源" }, 403);
    if (origin) headers["access-control-allow-origin"] = origin;
    if (request.method === "OPTIONS") {
      headers["access-control-allow-methods"] = "POST, OPTIONS"; headers["access-control-allow-headers"] = "authorization, content-type";
      return new Response(null, { status: 204, headers });
    }
    const pathname = new URL(request.url).pathname;
    const isCallback = pathname === "/v1/models" || pathname === "/v1/chat/completions";
    const accessToken = isCallback ? sage?.callbackToken() : config.token;
    if (!accessToken) return reply({ error: "Sage 私有桥接尚未配置" }, 503);
    const supplied = Buffer.from(request.headers.get("authorization") ?? ""), expected = Buffer.from(`Bearer ${accessToken}`);
    if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) return reply({ error: "历史服务访问凭据无效" }, 401);
    if (pathname === "/v1/models" && request.method === "GET") return reply({ object: "list", data: [{ id: "ai-stage-world-executor", object: "model", owned_by: "ai-stage" }] });
    if (!["/api/history", "/v1/chat/completions"].includes(pathname) || request.method !== "POST") return reply({ error: "找不到接口" }, 404);
    if (!store || !takes || !films) return reply({ error: "历史服务正在启动" }, 503);
    try {
      if (pathname === "/v1/chat/completions") return reply(await sage.backend(await request.json()));
      const input = await request.json() as Record<string, any>, session = input.sessionId;
      if (typeof session !== "string" || !/^[a-zA-Z0-9_-]{1,128}$/.test(session)) throw new HistoryError("会话 ID 无效", 400);
      if (input.world) await readWorldSnapshot(input.world);
      let result: unknown;
      switch (input.op) {
        case "services": result = await readServiceStatus(directory); break;
        case "status": result = store.status(session); break;
        case "authority": result = store.authority(session); break;
        case "checkpoint": result = store.readCheckpoint(session, input.checkpointId); break;
        case "initialize": result = store.initialize(session, input); break;
        case "save": result = store.save(session, input); break;
        case "fork": result = store.fork(session, input); break;
        case "prepareRestore": result = store.prepareRestore(session, input); break;
        case "commitRestore": result = store.finishRestore(session, input, true); break;
        case "abortRestore": result = store.finishRestore(session, input, false); break;
        case "lease": result = store.lease(session, input); break;
        case "validateLease": result = store.validateLease(session, input.token); break;
        case "actorPlan": result = await actors.plan(session, input); break;
        case "dialogueState": result = dialogue.state(session); break;
        case "dialogueProfile": result = store.characterProfile(session, input); break;
        case "dialoguePlan": result = await dialogue.plan(session, input); break;
        case "dialogueCommit": result = await dialogue.commit(session, input); break;
        case "dialogueSpeak": result = await dialogue.speak(session, input); break;
        case "sagePlan": result = await sage.plan(session, input); break;
        case "sageResult": result = await sage.result(session, input.taskRequestId); break;
        case "sageCancel": result = sage.cancel(session, input.taskRequestId); break;
        case "actorPrepare": result = await actors.prepare(session, input); break;
        case "actorFinish": result = await actors.finish(session, input); sage.complete(session, input.taskId, result); break;
        case "command": result = store.command(session, input); break;
        case "history": result = store.history(session, input); break;
        case "takeStart": result = takes.start(session, input); break;
        case "takeList": result = takes.list(session); break;
        case "takeInfo": result = await takes.info(session, input.takeId); break;
        case "takeAppend": result = await takes.append(session, input); break;
        case "takeStop": result = takes.stop(session, input); break;
        case "takeChunk": result = await takes.chunk(session, input.takeId, input.index); break;
        case "takeAttachVoice": result = takes.attachVoice(session, input); break;
        case "takeVoice": result = takes.voice(session, input); break;
        case "filmStart": result = await films.start(session, input); break;
        case "filmStatus": result = films.status(session, input.jobId); break;
        case "filmCancel": result = films.cancel(session, input.jobId); break;
        default: throw new HistoryError("未知历史操作", 400);
      }
      return reply(result);
    } catch (error) {
      return reply({ error: error instanceof Error ? error.message : "历史操作失败" }, error instanceof HistoryError ? error.status : 400);
    }
  },
});
// Acquire the listening port before touching authority generations or recording state.
store = new HistoryStore(resolve(directory, "history.sqlite"));
actors = new ActorPlanner(store, resolve(directory, "reasonerConnection.json"));
dialogue = new DialoguePlanner(store, resolve(directory, "reasonerConnection.json"));
sage = new SageDelegation(store, actors, resolve(directory, "sageConnection.json"));
takes = new TakeStore(store);
films = new FilmJobs(store, takes);
console.log(`AI Stage session history ${server.url.origin}`);
for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => { server.stop(true); films.close(); store.close(); process.exit(0); });
