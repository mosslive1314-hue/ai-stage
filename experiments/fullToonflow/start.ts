import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
const stageRoot = resolve(import.meta.dir, "../..");
const root = resolve(stageRoot, "vendor/Toonflow-app-master");
process.env.TOONFLOW_DATA_DIR = resolve(stageRoot, "experiments/fullToonflow/data");
const { createApp } = await import(pathToFileURL(resolve(root, "apps/server/src/app.ts")).href);
const app = await createApp({webRoot:resolve(root,"build/web"),dataDirectory:process.env.TOONFLOW_DATA_DIR,toolsRoot:resolve(root,"build/tools"),nodesRoot:resolve(root,"build/nodes"),extRoot:resolve(root,"build/ext"),skillsRoot:resolve(root,"packages/skills")});
const { registerStageGateway } = await import(pathToFileURL(resolve(stageRoot, "src/stageGateway.ts")).href);
const workspaceFiles = await import(pathToFileURL(resolve(root, "apps/server/src/utils/workspace/files.ts")).href);
registerStageGateway(app, { data: resolve(stageRoot, "experiments/sessionHistory/data"), roots: (process.env.AI_STAGE_WORKSPACE_ROOTS ?? resolve(stageRoot, "experiments/fullToonflow/data/workspaces")).split(";"), resolveFile: workspaceFiles.resolveWorkspaceFile, writeFile: workspaceFiles.writeWorkspaceFile });
const {initializeMcpRuntime}=await import(pathToFileURL(resolve(root,"apps/server/src/utils/mcp/runtime.ts")).href); await initializeMcpRuntime(app,"http://127.0.0.1:5300",resolve(root,"packages/mcp/src/stdio.ts")); const {startMobileLinkRuntime}=await import(pathToFileURL(resolve(root,"apps/server/src/utils/mobileLink/index.ts")).href); await startMobileLinkRuntime(app); app.listen(5300,"127.0.0.1",()=>console.log("AI Stage local http://127.0.0.1:5300/#/stage"));


