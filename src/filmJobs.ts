import { createWriteStream, existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { isAbsolute, relative, resolve } from "node:path";
import { spawn, type ChildProcess } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { canonicalSnapshotJson } from "../vendor/Toonflow-app-master/packages/nodes/trumanMap/src/worldSnapshot";
import { HistoryError, HistoryStore } from "./historyStore";
import { TakeStore } from "./takeStore";
type FilmJob = { id: string; session: string; take_id: string; directory: string; output: string; status: string; error: string; request_id: string; fingerprint: string; created_at: string; completed_at: string | null };
export class FilmJobs {
  private children = new Map<string, ChildProcess>();
  private roots: string[];
  private closed = false;
  constructor(private history: HistoryStore, private takes: TakeStore) {
    this.roots = (process.env.AI_STAGE_WORKSPACE_ROOTS ?? "").split(";").filter(Boolean).map(path => realpathSync(path));
    history.db.exec("CREATE TABLE IF NOT EXISTS film_jobs(id TEXT PRIMARY KEY,session TEXT NOT NULL,take_id TEXT NOT NULL,directory TEXT NOT NULL,output TEXT NOT NULL,status TEXT NOT NULL,error TEXT NOT NULL,request_id TEXT NOT NULL,fingerprint TEXT NOT NULL,created_at TEXT NOT NULL,completed_at TEXT,UNIQUE(session,request_id)); UPDATE film_jobs SET status='interrupted',error='影片服务已重启' WHERE status='running';");
  }
  private within(root: string, path: string) { const part = relative(root, path); return !!part && part !== ".." && !part.startsWith(".." + (process.platform === "win32" ? "\\" : "/")) && !isAbsolute(part); }
  status(session: string, id: unknown) {
    if (typeof id !== "string") throw new HistoryError("影片任务 ID 无效", 400);
    const row = this.history.db.query("SELECT * FROM film_jobs WHERE session=? AND id=?").get(session, id) as FilmJob | null;
    if (!row) throw new HistoryError("找不到影片任务", 404);
    return { id: row.id, takeId: row.take_id, directory: row.directory, output: row.output, status: row.status, error: row.error, createdAt: row.created_at, completedAt: row.completed_at };
  }
  async start(session: string, input: any) {
    if (typeof input.directory !== "string" || input.directory.length > 4096 || typeof input.requestId !== "string" || !input.requestId || input.requestId.length > 512) throw new HistoryError("影片任务参数无效", 400);
    const fingerprint = createHash("sha256").update(canonicalSnapshotJson(input)).digest("hex");
    const previous = this.history.db.query("SELECT id,fingerprint FROM film_jobs WHERE session=? AND request_id=?").get(session, input.requestId) as { id: string; fingerprint: string } | null;
    if (previous) { if (previous.fingerprint !== fingerprint) throw new HistoryError("影片任务请求 ID 内容冲突"); return this.status(session, previous.id); }
    if (this.children.size) throw new HistoryError("已有影片正在导出，请等待完成");
    const directory = realpathSync(input.directory);
    if (!this.roots.some(root => this.within(root, directory))) throw new HistoryError("导出目录不在此服务连接的工作区", 403);
    const info = await this.takes.info(session, input.takeId), manifestPath = resolve(directory, "manifest.json");
    if (statSync(manifestPath).size > 8000000) throw new HistoryError("影片工程元数据过大", 400);
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    if (manifest.format !== "ai-stage/take-export" || manifest.version !== 1 || manifest.takeId !== info.id || manifest.headerDigest !== info.headerDigest || manifest.headDigest !== info.headDigest || !Number.isInteger(manifest.fps) || manifest.fps < 1 || manifest.fps > 60 || !Array.isArray(manifest.parts) || manifest.parts.length > 50000) throw new HistoryError("影片工程与 Take 不匹配", 400);
    for (const part of manifest.parts) {
      if (typeof part.path !== "string" || !/^assets\/camera\d+Part\d+\.(mp4|webm)$/.test(part.path) || !this.within(directory, realpathSync(resolve(directory, part.path)))) throw new HistoryError("影片素材路径无效", 400);
    }
    if (!this.within(directory, realpathSync(resolve(directory, "film.html")))) throw new HistoryError("影片入口路径无效", 400);
    const cli = process.env.AI_STAGE_FILM_CLI ? resolve(process.env.AI_STAGE_FILM_CLI) : resolve(process.env.AI_STAGE_ROOT ?? process.cwd(), "vendor/openfilm/packages/openfilm/bin/openfilm.mjs");
    if (!existsSync(cli)) throw new HistoryError("此服务尚未安装 OpenFilm", 503);
    const id = randomUUID(), output = `edited${id.replaceAll("-", "")}.mp4`;
    // Recheck after the asynchronous Take read: another request might have started a render.
    const raced = this.history.db.query("SELECT id,fingerprint FROM film_jobs WHERE session=? AND request_id=?").get(session, input.requestId) as { id: string; fingerprint: string } | null;
    if (raced) { if (raced.fingerprint !== fingerprint) throw new HistoryError("影片任务请求 ID 内容冲突"); return this.status(session, raced.id); }
    if (this.children.size) throw new HistoryError("已有影片正在导出，请等待完成");
    this.history.db.query("INSERT INTO film_jobs VALUES(?,?,?,?,?,'running','',?,?,?,NULL)").run(id, session, info.id, directory, output, input.requestId, fingerprint, new Date().toISOString());
    const log = createWriteStream(resolve(directory, `render${id.replaceAll("-", "")}.log`), { flags: "wx" });
    const child = spawn(process.env.AI_STAGE_NODE_EXE ?? "node", [cli, "render", "--fps", String(manifest.fps), "--out", output], { cwd: directory, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    this.children.set(id, child);
    child.stdout?.on("data", chunk => log.write(chunk)); child.stderr?.on("data", chunk => log.write(chunk));
    let finished = false;
    const finish = (status: string, error = "") => {
      if (finished) return; finished = true;
      this.children.delete(id); log.end(); if (this.closed) return;
      this.history.db.query("UPDATE film_jobs SET status=?,error=?,completed_at=? WHERE id=? AND status='running'").run(status, error, new Date().toISOString(), id);
    };
    child.on("error", () => finish("failed", "无法启动 OpenFilm，请检查本地运行环境"));
    log.on("error", () => { this.kill(child); finish("failed", "影片日志无法写入，请检查工作区磁盘状态"); });
    child.on("close", code => {
      let complete = false;
      try { complete = code === 0 && existsSync(resolve(directory, output)) && statSync(resolve(directory, output)).size > 0; } catch { /* Surface a failed job if the output was moved while rendering. */ }
      finish(complete ? "complete" : "failed", complete ? "" : `OpenFilm 未完成导出（退出码 ${code}），请查看工程内的 render 日志`);
    });
    return this.status(session, id);
  }
  private kill(child: ChildProcess) {
    if (!child.pid || child.exitCode !== null) return;
    if (process.platform === "win32") spawn("taskkill.exe", ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" }).on("error", () => child.kill());
    else child.kill("SIGTERM");
  }
  cancel(session: string, id: unknown) {
    const job = this.status(session, id);
    if (job.status === "running") { this.history.db.query("UPDATE film_jobs SET status='cancelled',completed_at=? WHERE id=? AND session=?").run(new Date().toISOString(), job.id, session); const child = this.children.get(job.id); if (child) this.kill(child); }
    return this.status(session, job.id);
  }
  close() {
    this.closed = true;
    for (const [id, child] of this.children) { this.history.db.query("UPDATE film_jobs SET status='interrupted',error='影片服务已停止' WHERE id=? AND status='running'").run(id); this.kill(child); }
  }
}
