import type { createSceneViewport } from "./sceneViewport";
import type { SceneDocument } from "./sceneDocument";
import type { ActorFeedback, ActorProposal, WorldHistoryClient } from "./worldHistoryClient";
import { planStageActs } from "./stageDirector";
import { getPerformanceClips } from "./performanceClips";
import { getPerformanceObjectIds } from "./performanceDocument";
import { changeWorldControl } from "./worldControl";
import { parseSceneDocument } from "./sceneValidation";
import { canonicalSnapshotJson } from "./worldSnapshotCodec";

/** One live actor step, using the same compiler and world simulation as the editor. */
export function createWorldActorExecutor(viewport: ReturnType<typeof createSceneViewport>, client: WorldHistoryClient, readDocument: () => SceneDocument, applyDocument: (document: SceneDocument) => Promise<void>) {
  let active: { actor: string; controller: AbortController } | undefined;
  let pending: Promise<ActorFeedback> | undefined;
  function stop(actor?: string) {
    if (!active || actor && active.actor !== actor) return;
    active.controller.abort(new Error("角色行动已被接管或现场操作中断"));
    // Synchronous stop precedes any await/network request or ownership transfer.
    const change = changeWorldControl(readDocument(), viewport.getObjectPlacements(true), active.actor, "human", []);
    viewport.sync(change.document);
    void applyDocument(change.document);
  }
  async function execute(proposal: ActorProposal) {
    const controller = new AbortController(), signal = controller.signal;
    active = { actor: proposal.actor, controller };
    let installed = false;
    try {
      await client.validateLease(proposal.token); signal.throwIfAborted();
      const source = parseSceneDocument(JSON.parse(JSON.stringify(readDocument())));
      const checkpoint = await client.checkpoint(proposal.checkpointId); signal.throwIfAborted();
      // Presentation and live time may advance; scene edits require a fresh decision.
      if (canonicalSnapshotJson(source.objects) !== canonicalSnapshotJson(checkpoint.world.payload.scene.objects) || canonicalSnapshotJson(source.life) !== canonicalSnapshotJson(checkpoint.world.payload.scene.life)) throw new Error("角色决策后场景已编辑，请重新生成提案");
      if (source.life?.tracks?.some(track => track.objectId !== proposal.actor && getPerformanceObjectIds(track.objectId, source.objectGroups).includes(proposal.actor))) throw new Error("请先拆分角色的分组动线");
      const placements = new Map(viewport.getObjectPlacements(true).map(value => [value.id, value]));
      const actor = source.objects.find(object => object.id === proposal.actor);
      if (!actor || !placements.has(actor.id)) throw new Error("角色已离开现场");
      const planning = { ...source, objects: source.objects.map(object => ({ ...object, ...placements.get(object.id) })) };
      const action = proposal.intent.kind === "walk" ? "走到" : proposal.intent.kind === "look" ? "看向" : "站着";
      const compiled = planStageActs(planning, { actions: [{ who: actor.id, do: action, ...(proposal.intent.target ? { to: proposal.intent.target } : {}), seconds: proposal.intent.kind === "walk" ? undefined : 1.5 }] }, { createId: () => crypto.randomUUID(), geometry: viewport.createStageProbe() });
      if (compiled.skipped.length || !compiled.changedTrackIds.length) throw new Error(compiled.skipped.join("；") || "没有编译出角色动作");
      const track = compiled.document.life!.tracks!.find(value => compiled.changedTrackIds.includes(value.id))!;
      if (track.objectId !== actor.id || compiled.changedTrackIds.length !== 1 || compiled.created.length || compiled.upgraded.length) throw new Error("角色行动不能创建或替换其他对象");
      const movedActor = compiled.document.objects.find(object => object.id === actor.id)!;
      const move = getPerformanceClips(track, movedActor).filter(clip => clip.kind === "move").at(-1);
      const goal = move?.kind === "move" ? [...move.points.at(-1)!] : null;
      if (proposal.intent.kind === "walk" && !goal) throw new Error("无法为目标找到合法路线");
      const start = viewport.getWorldSeconds();
      // A new track ID cannot inherit the previous action's completion/scheduling state.
      track.id = crypto.randomUUID();
      delete track.startAt;
      const document: SceneDocument = { ...source, objects: source.objects.map(object => object.id === actor.id ? movedActor : object),
        time: { ...viewport.getWorldTime(), paused: false, speed: 1 },
        life: { ...compiled.document.life!, tracks: [...(source.life?.tracks ?? []).filter(value => value.objectId !== actor.id), track] } };
      const before = await viewport.saveWorldSnapshot(); signal.throwIfAborted();
      const targetPosition = proposal.intent.target ? placements.get(proposal.intent.target)?.position : undefined;
      const targetStart = targetPosition && { ...targetPosition };
      await client.actorPrepare(proposal, before, track.id, goal); signal.throwIfAborted();
      await client.validateLease(proposal.token); signal.throwIfAborted();
      installed = true;
      viewport.sync(document);
      await applyDocument(document); signal.throwIfAborted();
      await viewport.whenReady(); signal.throwIfAborted();
      await viewport.whenObjectsSettled(); signal.throwIfAborted();
      const installedScene = canonicalSnapshotJson([readDocument().objects, readDocument().life]);
      const began = performance.now(), timeout = Math.min(45000, Math.max(12000, (compiled.seconds + 8) * 1000));
      let outcome = "timeout", reason = "实际行动超时";
      while (performance.now() - began < timeout) {
        signal.throwIfAborted();
        await client.validateLease(proposal.token); signal.throwIfAborted();
        const live = viewport.getObjectPlacements(true).find(value => value.id === proposal.intent.target)?.position;
        if (targetStart && (!live || !readDocument().objects.some(object => object.id === proposal.intent.target && object.visible) || Math.hypot(live.x - targetStart.x, live.y - targetStart.y, live.z - targetStart.z) > 0.35)) { outcome = "changed"; reason = "目标已移动超过 0.35 米或不可见，停止旧行动并重新决策"; break; }
        if (canonicalSnapshotJson([readDocument().objects, readDocument().life]) !== installedScene) { outcome = "changed"; reason = "执行中场景或动线发生变化，停止旧行动并重新决策"; break; }
        const status = viewport.getLifeStatus().groups?.find(group => group.id === track.id);
        if (status?.blocked) { outcome = "blocked"; reason = status.blocked; break; }
        if (status?.completed && viewport.getWorldSeconds() - start >= 1) { outcome = "finished"; reason = "运行时轨道完成"; break; }
        await new Promise<void>(resolve => setTimeout(resolve, 200));
      }
      signal.throwIfAborted();
      // Freeze only this actor at its actual pose; never rewind the rest of the world.
      const stopped = changeWorldControl(readDocument(), viewport.getObjectPlacements(true), actor.id, "human", []);
      viewport.sync(stopped.document); await applyDocument(stopped.document); signal.throwIfAborted();
      await viewport.whenObjectsSettled(); signal.throwIfAborted();
      const world = await viewport.saveWorldSnapshot(); signal.throwIfAborted();
      const result = await client.actorFinish(proposal, world, outcome, reason); signal.throwIfAborted();
      return result.feedback;
    } catch (error) {
      if (installed && !signal.aborted) stop();
      throw error;
    } finally { if (active?.controller === controller) active = undefined; }
  }
  function run(proposal: ActorProposal) {
    if (active) throw new Error("已有角色正在执行行动");
    return pending = execute(proposal);
  }
  return { run, stop, isRunning: () => !!active, whenStopped: () => pending?.then(() => {}, () => {}) ?? Promise.resolve() };
}
