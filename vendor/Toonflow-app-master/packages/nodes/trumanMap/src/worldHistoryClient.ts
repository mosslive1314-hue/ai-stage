import type { WorldSnapshot } from "./worldSnapshot";
import type { TakeInfo, TakeSegment, TakeSummary } from "./worldTake";
import type { VoiceAudio, TakeVoiceCue } from "./worldVoice";
export type HistoryCursor = { generation: number; branch: string; revision: number };
export type HistoryAuthority = { cursor: HistoryCursor; pending: boolean; headSeq: number; checkpointId: string; confirmedAt: number };
export type HistoryControls = Record<string, { owner: "human" | "ai"; epoch: number; suspendedTracks?: string[] }>;
export type WorldHistoryState = {
  cursor: HistoryCursor; pending: string | null; controls: HistoryControls;
  branches: { id: string; name: string; parent: string | null; fork_seq: number; head_seq: number; head_checkpoint: string }[];
  checkpoints: { id: string; branch: string; seq: number; created_at: string }[];
};
export type WorldHistoryRestore = { ticket: string; checkpoint: { id: string; branch: string; seq: number; world: WorldSnapshot; controls: HistoryControls }; cursor: HistoryCursor };
export type WorldHistoryEvent = { branch: string; seq: number; id: string; type: string; payload: { text?: string }; observers: string[] | null };
export type FilmJobStatus = { id: string; takeId: string; directory: string; output: string; status: "running" | "complete" | "failed" | "cancelled" | "interrupted"; error: string; createdAt: string; completedAt: string | null };
export type WorldHistoryClient = ReturnType<typeof createWorldHistoryClient>;
export type ActorTaskContract = { allowedKinds: ("walk" | "look" | "wait")[]; target: string | null; observationId: string | null; stopAfterSuccess: boolean };
export type ActorProposal = { taskId: string; actor: string; checkpointId: string; cursor: HistoryCursor; token: string; intent: { kind: "walk" | "look" | "wait"; target: string | null; reason: string }; contract?: ActorTaskContract; authorization?: { allowedKinds: string[]; observed: boolean; completed: boolean; reason: string }; environmentSignature?: string; previousAttempt?: { environmentChanged: boolean }; status: "proposed"; executed: false; model: string; seconds: number };
export type ActorFeedback = { taskId: string; kind: string; target: string | null; succeeded: boolean; moved: number; distance: number | null; text: string; reason: string };
export type CharacterProfile = { actor: string; persona: string; objective: string; knowledge: string; withheld?: string };
export type DialogueState = { cursor: HistoryCursor; profiles: Record<string, CharacterProfile>; lines: { id: string; seq: number; branch: string; observers: string[]; payload: { actor: string; source: "human" | "ai"; text: string; replyTo: string | null } }[] };
export type DialogueProposal = { taskId: string; actor: string; token: string; text: string; replyTo: string | null; model: string; seconds: number };
export type StageServices = { checkedAt: string; history: { ready: boolean; message: string }; model: { configured: boolean; ready: boolean; name?: string; message: string }; sage: { configured: boolean; ready: boolean; message: string } };
export function createWorldHistoryClient(readConnection: () => Promise<string>) {
  let connection: Promise<string> | undefined, readAt = 0, scope = "", confirmed: HistoryAuthority | undefined;
  function connectionText() {
    if (!connection || performance.now() - readAt > 30000) {
      readAt = performance.now();
      connection = readConnection().catch(error => { connection = undefined; throw error; });
    }
    return connection;
  }
  async function request<T>(op: string, input: Record<string, unknown> = {}, signal?: AbortSignal): Promise<T> {
    const config = JSON.parse(await connectionText()) as { url: string; token?: string; sessionId: string; directory?: string; nodeId?: string };
    const requestScope = JSON.stringify([config.url, config.sessionId, config.directory, config.nodeId]);
    if (scope !== requestScope) { scope = requestScope; confirmed = undefined; }
    const gateway = config.url === "/api/stage/history";
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(config.sessionId)) throw new Error("当前工作区的历史服务连接无效");
    let endpoint: string, headers: Record<string, string> = { "content-type": "application/json" };
    if (gateway) {
      if (typeof config.directory !== "string" || !/^[a-f0-9-]{36}$/.test(config.nodeId ?? "")) throw new Error("片场连接缺少项目绑定，请重新打开项目");
      endpoint = config.url; headers["x-toonflow-workspace"] = "1";
    } else {
      const url = new URL(config.url);
      if (url.protocol !== "http:" || url.hostname !== "127.0.0.1" || url.username || url.password || !/^[a-f0-9]{64}$/.test(config.token ?? "")) throw new Error("当前工作区的历史服务连接无效");
      endpoint = url.origin + "/api/history"; headers.authorization = `Bearer ${config.token}`;
    }
    const body = JSON.stringify({ ...input, ...(gateway ? { projectDirectory: config.directory, projectNodeId: config.nodeId } : {}), op, sessionId: config.sessionId, requestId: input.requestId ?? crypto.randomUUID() });
    // Retrying the exact request ID is safe even when the first response was lost after commit.
    let response: Response;
    const requestSignal = () => signal ? AbortSignal.any([signal, AbortSignal.timeout(120000)]) : AbortSignal.timeout(120000);
    try { response = await fetch(endpoint, { method: "POST", headers, body, signal: requestSignal() }); }
    catch { signal?.throwIfAborted(); response = await fetch(endpoint, { method: "POST", headers, body, signal: requestSignal() }); }
    const result = await response.json();
    if (!response.ok) {
      if ([401, 403].includes(response.status)) { connection = undefined; confirmed = undefined; }
      throw Object.assign(new Error(result.error || "历史操作失败"), { status: response.status });
    }
    const cursor = result.cursor, headSeq = result.headSeq ?? result.seq ?? result.branches?.find((branch: { id: string }) => branch.id === cursor?.branch)?.head_seq;
    if (requestScope === scope && cursor && Number.isSafeInteger(cursor.generation) && Number.isSafeInteger(cursor.revision) && Number.isSafeInteger(headSeq)
      && (!confirmed || cursor.generation > confirmed.cursor.generation || cursor.generation === confirmed.cursor.generation
        && (cursor.branch !== confirmed.cursor.branch || cursor.revision >= confirmed.cursor.revision))) {
      confirmed = { cursor, headSeq, checkpointId: result.checkpointId ?? result.branches?.find((branch: { id: string }) => branch.id === cursor.branch)?.head_checkpoint ?? "", pending: !!result.pending, confirmedAt: performance.now() };
    }
    return result as T;
  }
  return {
    async services(): Promise<StageServices> {
      const response = await fetch("/api/stage/services", { method: "POST", headers: { "content-type": "application/json", "x-toonflow-workspace": "1" }, body: "{}", signal: AbortSignal.timeout(12000) });
      const result = await response.json(); if (!response.ok) throw new Error(result.error || "服务检查失败"); return result;
    },
    status: () => request<WorldHistoryState>("status"),
    dialogueState: () => request<DialogueState>("dialogueState"),
    dialogueProfile: (cursor: HistoryCursor, profile: CharacterProfile) => request("dialogueProfile", { cursor, ...profile }),
    dialoguePlan: (cursor: HistoryCursor, actor: string, requestId: string, signal?: AbortSignal) => request<DialogueProposal>("dialoguePlan", { cursor, actor, requestId }, signal),
    dialogueCommit: (proposal: DialogueProposal) => request("dialogueCommit", { taskId: proposal.taskId, token: proposal.token }),
    dialogueSpeak: (token: string, text: string, requestId: string) => request("dialogueSpeak", { token, text, requestId }),
    authority: (signal?: AbortSignal) => request<Omit<HistoryAuthority, "confirmedAt">>("authority", {}, signal),
    confirmedAuthority: () => confirmed,
    takeStart: (cursor: HistoryCursor, fps: number, binding: string) => request<{ id: string; headDigest: string }>("takeStart", { cursor, fps, binding }),
    takeList: () => request<TakeSummary[]>("takeList"),
    takeInfo: (takeId: string) => request<TakeInfo>("takeInfo", { takeId }),
    takeAppend: (takeId: string, segment: TakeSegment) => request<{ nextFrame: number; nextSegment: number; digest: string }>("takeAppend", { takeId, segment }),
    takeStop: (takeId: string, expectedFrames: number, interrupted = false) => request("takeStop", { takeId, expectedFrames, interrupted }),
    takeChunk: (takeId: string, index: number) => request<TakeSegment>("takeChunk", { takeId, index }),
    takeAttachVoice: (takeId: string, clipId: string, actor: string, epoch: number, cursor: HistoryCursor, offsetUs: number, audio: VoiceAudio) => request<TakeVoiceCue>("takeAttachVoice", { takeId, clipId, actor, epoch, cursor, offsetUs, audio }),
    takeVoice: (takeId: string, clipId: string) => request<VoiceAudio>("takeVoice", { takeId, clipId }),
    filmStart: (takeId: string, directory: string) => request<FilmJobStatus>("filmStart", { takeId, directory }),
    filmStatus: (jobId: string) => request<FilmJobStatus>("filmStatus", { jobId }),
    filmCancel: (jobId: string) => request<FilmJobStatus>("filmCancel", { jobId }),
    checkpoint: (checkpointId: string) => request<{ world: WorldSnapshot; controls: HistoryControls; seq: number; branch: string }>("checkpoint", { checkpointId }),
    initialize: (world: WorldSnapshot) => request("initialize", { world }),
    save: (cursor: HistoryCursor, world: WorldSnapshot, change?: unknown) => request("save", { cursor, world, change }),
    fork: (cursor: HistoryCursor, checkpointId: string, name: string) => request<{ branchId: string; checkpointId: string }>("fork", { cursor, checkpointId, name }),
    prepareRestore: (cursor: HistoryCursor, checkpointId: string) => request<WorldHistoryRestore>("prepareRestore", { cursor, checkpointId }),
    finishRestore: (ticket: string, commit: boolean) => request(commit ? "commitRestore" : "abortRestore", { ticket }),
    history: (checkpointId: string, actor?: string, after = -1, limit = 100) => request<{ events: WorldHistoryEvent[]; nextAfter: number; throughSeq: number }>("history", { checkpointId, actor, after, limit }),
    lease: (cursor: HistoryCursor, actor: string, owner: string) => request<{ token: string }>("lease", { cursor, actor, owner }),
    actorPlan: (cursor: HistoryCursor, actor: string, objective: string, requestId: string = crypto.randomUUID(), signal?: AbortSignal, contract?: ActorTaskContract, previousTaskId?: string) => request<ActorProposal>("actorPlan", { cursor, actor, objective, requestId, contract, previousTaskId }, signal),
    sagePlan: (cursor: HistoryCursor, actor: string, objective: string, requestId: string, signal?: AbortSignal, contract?: ActorTaskContract, audio?: VoiceAudio) => request<ActorProposal>("sagePlan", { cursor, actor, objective, requestId, contract, audio }, signal),
    sageResult: (taskRequestId: string, signal?: AbortSignal) => request<{ delegateId: string; taskId: string; content: string; actualFeedbackReturned: boolean }>("sageResult", { taskRequestId }, signal),
    sageCancel: (taskRequestId: string) => request("sageCancel", { taskRequestId }),
    actorPrepare: (proposal: ActorProposal, world: WorldSnapshot, trackId: string, goal: number[] | null) => request("actorPrepare", { taskId: proposal.taskId, token: proposal.token, intent: proposal.intent, world, trackId, goal }),
    actorFinish: (proposal: ActorProposal, world: WorldSnapshot, outcome: string, reason: string) => request<{ feedback: ActorFeedback; cursor: HistoryCursor }>("actorFinish", { taskId: proposal.taskId, token: proposal.token, world, outcome, reason }),
    validateLease: (token: string) => request("validateLease", { token }),
    command: (token: string, world: WorldSnapshot, action: unknown, requestId = crypto.randomUUID()) => request("command", { token, world, action, requestId }),
  };
}
