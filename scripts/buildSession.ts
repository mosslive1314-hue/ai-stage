import { resolve } from "node:path";
const result = await Bun.build({
  entrypoints: [resolve("src/server.ts")], target: "bun", outdir: resolve("build/session"),
  plugins: [{ name: "sceneSchemaRuntime", setup(build) {
    build.onResolve({ filter: /^@toonflow\/nodes-scaffold\/runtime$/ }, () => ({ path: resolve("src/sceneRuntime.ts") }));
  } }],
});
if (!result.success) { for (const log of result.logs) console.error(log); process.exit(1); }
console.log(`Session service: ${result.outputs.length} files`);
