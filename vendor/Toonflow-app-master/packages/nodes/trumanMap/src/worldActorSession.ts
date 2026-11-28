import type { ActorFeedback, ActorProposal, ActorTaskContract, WorldHistoryClient } from "./worldHistoryClient";
import type { WorldSnapshot } from "./worldSnapshot";
import type { VoiceAudio } from "./worldVoice";

export type ActorSessionTask = { actor: string; objective: string; contract?: ActorTaskContract; audio?: VoiceAudio; voiceRequestId?: string; voiceFence?: { branch: string; generation: number; epoch: number } };
export type ActorSessionState = { running: boolean; actor: string; step: number; limit: number; phase: "idle" | "observing" | "planning" | "executing" | "waiting" | "limit" | "stopped" | "failed"; message: string; results: { actor: string; taskId: string; kind: string; target: string | null; feedback: ActorFeedback }[] };
export function createWorldActorSession(client: WorldHistoryClient, options: {
  begin: () => Promise<void>; finish: () => void; capture: () => Promise<WorldSnapshot>;
  execute: (proposal: ActorProposal) => Promise<ActorFeedback>; stop: () => void; changed: (state: ActorSessionState) => void;
}) {
  let controller: AbortController | undefined, pending: Promise<void> | undefined;
  let state: ActorSessionState = { running: false, actor: "", step: 0, limit: 0, phase: "idle", message: "", results: [] };
  function update(change: Partial<ActorSessionState>) { state = { ...state, ...change }; options.changed(state); }
  function stop(message = "连续决策已停止") {
    if (!controller) return;
    controller.abort(new Error(message));
    options.stop();
  }
  async function loop(tasks: readonly ActorSessionTask[], limit: number, signal: AbortSignal, source: "direct" | "sage") {
    let fence: { branch: string; generation: number; epochs: Map<string, number> } | undefined;
    const failedIntents = new Map<string, { signature: string; taskId: string }>(), failures = new Map<string, number>(), waiting = new Set<string>();
    function checkRoster(current: Awaited<ReturnType<WorldHistoryClient["status"]>>) {
      signal.throwIfAborted();
      if (current.pending || tasks.some(task => current.controls[task.actor]?.owner !== "ai" || task.voiceFence && (task.voiceFence.branch !== current.cursor.branch || task.voiceFence.generation !== current.cursor.generation || task.voiceFence.epoch !== current.controls[task.actor]?.epoch))) throw new Error("本轮有角色已被接管、语音已过期或现场正在恢复，整轮调度停止");
      fence ??= { ...current.cursor, epochs: new Map(tasks.map(task => [task.actor, current.controls[task.actor]!.epoch])) };
      if (fence.branch !== current.cursor.branch || fence.generation !== current.cursor.generation || tasks.some(task => fence!.epochs.get(task.actor) !== current.controls[task.actor]!.epoch)) throw new Error("现场分支、任务代次或参与角色控制权已变化，整轮调度停止");
    }
    let sageRequest: string | undefined;
    let nextActor = 0;
    try {
      for (let step = 1; step <= limit; step++) {
        signal.throwIfAborted();
        // ACT: At most eight actors/actions, serial round-robin; a waiting actor leaves this round.
        while (waiting.has(tasks[nextActor % tasks.length]!.actor)) nextActor++;
        const { actor, objective, contract, audio, voiceRequestId } = tasks[nextActor++ % tasks.length]!;
        update({ actor, step, phase: "observing", message: `第 ${step}/${limit} 步：读取当前角色的现场与私有观察` });
        let begun = false;
        try {
          await options.begin(); begun = true; signal.throwIfAborted();
          const current = await client.status(); signal.throwIfAborted();
          checkRoster(current);
          const world = await options.capture(); signal.throwIfAborted();
          await client.save(current.cursor, world); signal.throwIfAborted();
        } finally { if (begun) options.finish(); }
        const current = await client.status(); signal.throwIfAborted();
        checkRoster(current);
        update({ phase: "planning", message: `第 ${step}/${limit} 步：模型决策中，可随时停止或真人接管` });
        const requestId = audio && voiceRequestId ? voiceRequestId : crypto.randomUUID();
        if (source === "sage") sageRequest = requestId;
        const proposal = source === "sage" ? await client.sagePlan(current.cursor, actor, objective, requestId, signal, contract, audio) : await client.actorPlan(current.cursor, actor, objective, requestId, signal, contract, failedIntents.get(actor)?.taskId);
        signal.throwIfAborted();
        checkRoster(await client.status());
        const signature = `${proposal.intent.kind}/${proposal.intent.target ?? ""}`;
        if (failedIntents.get(actor)?.signature === signature && !proposal.previousAttempt?.environmentChanged) throw new Error("现场未变化，模型重复提出该角色刚才未完成的行动，已停止");
        update({ phase: "executing", message: `第 ${step}/${limit} 步：执行并核验现场` });
        const feedback = await options.execute(proposal); signal.throwIfAborted();
        checkRoster(await client.status());
        update({ results: [...state.results, { actor, taskId: proposal.taskId, kind: proposal.intent.kind, target: proposal.intent.target, feedback }] });
        if (sageRequest) {
          update({ message: "实际动作已核验，正在等待 Sage 收到反馈" });
          const delivered = await client.sageResult(sageRequest, signal);
          signal.throwIfAborted();
          if (delivered.taskId !== proposal.taskId || delivered.content !== feedback.text || !delivered.actualFeedbackReturned) throw new Error("Sage 委托反馈不匹配");
          update({ phase: "limit", message: "Sage 委托已结束，实际执行结果已交还 Sage" });
          return;
        }
        if (feedback.succeeded) failedIntents.delete(actor);
        else failedIntents.set(actor, { signature, taskId: proposal.taskId });
        failures.set(actor, feedback.succeeded ? 0 : (failures.get(actor) ?? 0) + 1);
        if (failures.get(actor)! >= 2) throw new Error("同一角色连续两次行动未完成，已停止本轮调度");
        if (proposal.intent.kind === "wait") waiting.add(actor);
        if (waiting.size === tasks.length) { update({ phase: "waiting", message: "所有参与角色均选择等待，本轮调度结束" }); return; }
      }
      update({ phase: "limit", message: `已达到 ${limit} 步上限，本轮连续决策结束` });
    } catch (error) {
      update({ phase: signal.aborted ? "stopped" : "failed", message: error instanceof Error ? error.message : "连续决策未完成" });
    } finally { if (sageRequest) { try { await client.sageCancel(sageRequest); } catch { /* The server also has a bounded task timeout. */ } } update({ running: false }); }
  }
  function run(actor: string | readonly ActorSessionTask[], objective: string, limit: number, source: "direct" | "sage" = "direct") {
    if (controller) throw new Error("已有连续决策正在运行或退出");
    const tasks = (typeof actor === "string" ? [{ actor, objective }] : actor).map((task: ActorSessionTask) => ({ actor: task.actor, objective: task.objective.trim(), contract: task.contract ? JSON.parse(JSON.stringify(task.contract)) as ActorTaskContract : undefined }));
    if (!tasks.length || tasks.length > 8 || new Set(tasks.map(task => task.actor)).size !== tasks.length || tasks.some(task => !task.actor || !task.objective || task.objective.length > 1000) || !Number.isInteger(limit) || limit < tasks.length || limit > 8 || source === "sage" && tasks.length !== 1) throw new Error("请选择 1–8 个不同角色并填写各自目标，总行动上限须为角色数至 8；Sage 仅支持单角色委托");
    const current = controller = new AbortController();
    update({ running: true, actor: tasks[0]!.actor, step: 0, limit, phase: "observing", message: "正在开始有上限的角色调度", results: [] });
    const timer = setTimeout(() => stop("已达到四分钟时长上限，连续决策停止"), 240000);
    pending = loop(tasks, limit, current.signal, source).finally(() => { clearTimeout(timer); if (controller === current) controller = undefined; });
    return pending;
  }
  function clear() {
    if (controller) throw new Error("请先等待连续决策停止");
    update({ running: false, actor: "", step: 0, limit: 0, phase: "idle", message: "", results: [] });
  }
  return { run, stop, clear, whenStopped: () => pending ?? Promise.resolve() };
}
