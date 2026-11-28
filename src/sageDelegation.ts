import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { HistoryError, HistoryStore } from "./historyStore";
import { ActorPlanner } from "./actorPlanner";
import { readVoiceAudio } from "../vendor/Toonflow-app-master/packages/nodes/trumanMap/src/worldVoice";

type Deferred = { promise: Promise<any>; resolve: (value: any) => void; reject: (error: Error) => void };
function deferred(): Deferred {
  let resolve!: Deferred["resolve"], reject!: Deferred["reject"];
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  void promise.catch(() => {});
  return { promise, resolve, reject };
}
type Job = { key: string; fingerprint: string; session: string; input: any; fence: { branch: string; generation: number; epoch: number }; requested: Deferred; proposal: Deferred; feedback: Deferred; delivered: Deferred; socket: WebSocket; timer: ReturnType<typeof setTimeout>; pump?: ReturnType<typeof setInterval>; delegateId?: string; taskId?: string; callback?: Promise<any>; query?: string; closed: boolean };

/** One native Sage worker, one explicitly scoped editor task. Audio is discarded. */
export class SageDelegation {
  private jobs = new Map<string, Job>();
  private active?: Job;
  private cancelled = new Map<string, number>();
  constructor(private store: HistoryStore, private actors: ActorPlanner, private configPath: string) {}
  callbackToken() {
    try {
      const token = JSON.parse(readFileSync(this.configPath, "utf8")).callbackToken;
      return typeof token === "string" && /^[a-f0-9]{64}$/.test(token) ? token : "";
    } catch { return ""; }
  }
  private check(job: Job, allowClosed = false) {
    const state = this.store.status(job.session), control = state.controls[job.input.actor];
    if ((!allowClosed && job.closed) || state.pending || !control || control.owner !== "ai" || control.epoch !== job.fence.epoch || state.cursor.branch !== job.fence.branch || state.cursor.generation !== job.fence.generation) throw new HistoryError("Sage 委托的现场或控制权已失效");
  }
  plan(session: string, input: any) {
    if (typeof input.requestId !== "string" || !/^[a-zA-Z0-9_-]{1,128}$/.test(input.requestId) || typeof input.objective !== "string" || !input.objective.trim() || input.objective.length > 700) throw new HistoryError("Sage 任务目标应为 1–700 字", 400);
    const voice = input.audio === undefined ? undefined : readVoiceAudio(input.audio);
    const voiceDigest = voice && createHash("sha256").update(voice.pcm).digest("hex");
    const key = `${session}/${input.requestId}`, fingerprint = createHash("sha256").update(JSON.stringify([input.cursor, input.actor, input.objective, input.contract ?? null, voiceDigest ?? null])).digest("hex");
    for (const [id, expiry] of this.cancelled) if (expiry < Date.now()) this.cancelled.delete(id);
    if (this.cancelled.has(key)) throw new HistoryError("Sage 任务已取消，不能迟到启动");
    const old = this.jobs.get(key);
    if (old) { if (old.fingerprint !== fingerprint) throw new HistoryError("Sage 任务 ID 内容不同"); this.check(old); return old.proposal.promise; }
    if (this.active) throw new HistoryError("Sage 正在处理另一项角色委托", 429);
    this.store.lease(session, { cursor: input.cursor, actor: input.actor, owner: "ai" });
    const state = this.store.status(session);
    const config = JSON.parse(readFileSync(this.configPath, "utf8"));
    const url = new URL(config.url);
    if (url.protocol !== "ws:" || url.hostname !== "127.0.0.1") throw new HistoryError("Sage 连接必须使用本机私有隧道", 400);
    const socket = new WebSocket(url);
    const job: Job = { key, fingerprint, session, input, fence: { ...state.cursor, epoch: state.controls[input.actor]!.epoch }, requested: deferred(), proposal: deferred(), feedback: deferred(), delivered: deferred(), socket, timer: setTimeout(() => this.cancel(session, input.requestId, "Sage 委托超过两分钟"), 120000), closed: false };
    this.jobs.set(key, job); this.active = job;
    // Bound receipt retention; an old ID never silently creates another execution.
    if (this.jobs.size > 128) { const first = this.jobs.keys().next().value; if (first && first !== key) this.jobs.delete(first); }
    let pending = 0;
    socket.onmessage = event => {
      try {
        const message = JSON.parse(String(event.data));
        if (message.type === "ready") {
          this.check(job);
          socket.send(JSON.stringify({ type: "playback_state", playback: { playing: false, queued_seconds: 0, epoch: message.output_epoch ?? 0 } }));
          if (!voice) { socket.send(JSON.stringify({ type: "text", text: `Please delegate this stage task to your backend. Do not claim it is completed before the backend returns actual world feedback. Task: ${input.objective}` })); pending++; }
          let offset = 0, sequence = 0, lastDrain = 0;
          job.pump = setInterval(() => {
            if (job.closed || pending >= 2 || socket.readyState !== WebSocket.OPEN) return;
            try {
              this.check(job);
              if (voice && offset < voice.pcm.length) {
                const chunk = new Uint8Array(64000); chunk.set(voice.pcm.subarray(offset, offset + 64000)); offset += 64000;
                socket.send(JSON.stringify({ type: "audio", data: Buffer.from(chunk).toString("base64"), input_sequence: ++sequence, input_queue_seconds: 0 })); pending++;
              } else if (Date.now() - lastDrain >= 1000) { socket.send(JSON.stringify({ type: "drain" })); pending++; lastDrain = Date.now(); }
            } catch (error) { this.fail(job, error instanceof Error ? error : new Error("语音任务已失效")); }
          }, 100);
        } else if (message.type === "consumed") pending = Math.max(0, pending - 1);
        else if (message.type === "delegate_request") {
          this.check(job);
          if (job.delegateId && job.delegateId !== message.task_id) throw new HistoryError("本轮只允许一项 Sage 委托");
          job.delegateId = message.task_id; job.requested.resolve(message.task_id);
        } else if (message.type === "delegate_result") {
          this.check(job);
          if (message.payload?.task_id !== job.delegateId || message.payload?.status !== "ok") throw new HistoryError("Sage 返回的委托结果不匹配");
          void job.feedback.promise.then(feedback => {
            this.check(job);
            if (message.payload.content !== feedback.text) throw new HistoryError("Sage 反馈与实际执行结果不同");
            job.delivered.resolve({ delegateId: job.delegateId, taskId: job.taskId, content: feedback.text, actualFeedbackReturned: true });
            this.close(job);
          }).catch(error => this.fail(job, error));
        } else if (message.type === "error") this.fail(job, new Error("Sage 原生会话报错"));
        // Native speech/audio never plays in the product's text task mode.
      } catch (error) { this.fail(job, error instanceof Error ? error : new Error("Sage 协议错误")); }
    };
    socket.onerror = () => this.fail(job, new Error("Sage 私有连接失败"));
    socket.onclose = () => { if (!job.closed) this.fail(job, new Error("Sage 会话提前断开")); };
    return job.proposal.promise;
  }
  async backend(input: any) {
    const job = this.active;
    if (!job) throw new HistoryError("没有已授权的 Sage 角色任务");
    this.check(job);
    let task: any;
    try { task = JSON.parse(input.messages?.findLast((item: any) => item.role === "user")?.content); } catch { throw new HistoryError("Sage 委托格式无效", 400); }
    if (task?.type !== "delegate" || !/^task_[a-f0-9]{12}$/.test(task.task_id) || typeof task.query !== "string" || !task.query.trim()) throw new HistoryError("Sage 委托内容无效", 400);
    // Bind HTTP callbacks to the task announced on this exact native WS session.
    // A delayed callback from a closed session cannot adopt the next editor job.
    const delegateId = await Promise.race([job.requested.promise, new Promise((_, reject) => setTimeout(() => reject(new HistoryError("Sage 委托尚未由原生会话确认")), 2000))]);
    this.check(job);
    if (delegateId !== task.task_id || (job.query && job.query !== task.query)) throw new HistoryError("Sage 回调不属于当前会话或重复内容不同");
    job.query = task.query;
    job.callback ??= (async () => {
      const proposal = await this.actors.plan(job.session, { ...job.input, objective: `${job.input.objective}\nSage 委托：${task.query.slice(0, 270)}` });
      this.check(job); job.taskId = (proposal as any).taskId; job.proposal.resolve(proposal);
      const feedback = await job.feedback.promise;
      this.check(job);
      return { id: task.task_id, object: "chat.completion", model: "ai-stage-world-executor", choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: JSON.stringify({ content: feedback.text }) } }] };
    })();
    try { return await job.callback; } catch (error) { this.fail(job, error instanceof Error ? error : new Error("Sage 委托失败")); throw error; }
  }
  complete(session: string, taskId: string, result: any) {
    const job = this.active;
    if (!job || job.session !== session || job.taskId !== taskId) return;
    this.check(job);
    // Called only after ActorPlanner.finish measures and commits the real world.
    job.feedback.resolve(result.feedback);
  }
  result(session: string, requestId: string) {
    const job = this.jobs.get(`${session}/${requestId}`);
    if (!job) throw new HistoryError("Sage 委托不存在");
    this.check(job, true);
    return job.delivered.promise;
  }
  cancel(session: string, requestId: string, reason = "Sage 角色任务已停止") {
    if (typeof requestId !== "string" || !/^[a-zA-Z0-9_-]{1,128}$/.test(requestId)) throw new HistoryError("Sage 任务 ID 无效", 400);
    if (this.cancelled.size >= 256) { const first = this.cancelled.keys().next().value; if (first) this.cancelled.delete(first); }
    this.cancelled.set(`${session}/${requestId}`, Date.now() + 300000);
    const job = this.jobs.get(`${session}/${requestId}`);
    if (job && !job.closed) this.fail(job, new HistoryError(reason));
    return { cancelled: true };
  }
  private close(job: Job) { job.closed = true; clearTimeout(job.timer); clearInterval(job.pump); if (this.active === job) this.active = undefined; job.socket.close(); }
  private fail(job: Job, error: Error) { if (job.closed) return; job.requested.reject(error); job.proposal.reject(error); job.feedback.reject(error); job.delivered.reject(error); this.close(job); }
}
