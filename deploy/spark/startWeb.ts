import { resolve } from "node:path";
import { mkdirSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";

const release = resolve(import.meta.dir, "..");
const data = resolve(process.env.AI_STAGE_WEB_DATA ?? resolve(release, "../data/web"));
const history = resolve(process.env.AI_STAGE_DATA ?? resolve(release, "../data/history"));
mkdirSync(resolve(data, "multiTenant/workspaces"), { recursive: true, mode: 0o700 });
mkdirSync(history, { recursive: true, mode: 0o700 });
process.env.TOONFLOW_DATA_DIR = data;
process.env.AI_STAGE_AUTHENTICATED_WEB = "1";
const settings = JSON.parse(readFileSync(resolve(data, "settings.json"), "utf8"));
if (settings.settings?.multiTenantEnabled !== true) throw new Error("请先通过 configureWeb 配置私有创作账号");
const { createApp } = await import("../../vendor/Toonflow-app-master/apps/server/src/app");
const pluginRevision = createHash("sha256").update(readFileSync(resolve(release, "nodes/trumanMap.umd.js"))).digest("hex");
const app = await createApp({ webRoot: resolve(release, "web"), dataDirectory: data, nodesRoot: resolve(release, "nodes"), pluginRevision, compressAssets: true });
const { registerStageGateway } = await import("../../src/stageGateway");
const { resolveWorkspaceFile, writeWorkspaceFile } = await import("../../vendor/Toonflow-app-master/apps/server/src/utils/workspace/files");
registerStageGateway(app, { data: history, roots: [resolve(data, "multiTenant/workspaces")], authenticatedWeb: true, resolveFile: resolveWorkspaceFile, writeFile: writeWorkspaceFile });
const { startMultiTenantRuntime } = await import("../../vendor/Toonflow-app-master/apps/server/src/utils/multiTenant");
await startMultiTenantRuntime(app, undefined, { hostname: "127.0.0.1" });
// No public control listener, mobile-link service or MCP listener is started here.
console.log("AI Stage private authenticated Web: 127.0.0.1:10888");
