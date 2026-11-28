import { createTakeSegment, readTakeSegment, type RecordedTakeFrame } from "./worldTake";
import { readWorldSnapshot, snapshotDigest, type WorldSnapshot } from "./worldSnapshot";
import type { HistoryAuthority, HistoryCursor, WorldHistoryClient } from "./worldHistoryClient";
import { readVoiceAudio } from "./worldVoice";

export function createWorldTakeRecorder(client: WorldHistoryClient, source: { world: () => Promise<WorldSnapshot>; binding: () => string; frame: (index: number, timeUs: number, eventSeq: number, binding: string) => RecordedTakeFrame }, fps = 10, segmentFrames = 20) {
  let id = "", binding = "", fence: HistoryCursor, previous = "", segmentIndex = 0, nextFrame = 0, durableFrames = 0, lastTimeUs = -1, closed = false;
  let buffer: RecordedTakeFrame[] = [], uploads = Promise.resolve(), queuedFrames = 0, failure: Error | undefined, lastEventSeq = -1;
  let heartbeat: ReturnType<typeof setTimeout> | undefined, pollController: AbortController | undefined;
  function checkAuthority(authority: Omit<HistoryAuthority, "confirmedAt">) {
    if (authority.pending || authority.cursor.branch !== fence.branch || authority.cursor.generation !== fence.generation) throw new Error("历史分支已变化，当前 Take 不能继续录制");
  }
  function flush() {
    if (!buffer.length) return uploads;
    const frames = buffer; buffer = []; queuedFrames += frames.length;
    uploads = uploads.then(async () => {
      // Recheck at both the client and server before admitting a sealed segment.
      checkAuthority(await client.authority(AbortSignal.timeout(5000)));
      const segment = await createTakeSegment(segmentIndex, previous, frames);
      const receipt = await client.takeAppend(id, segment);
      previous = receipt.digest; segmentIndex = receipt.nextSegment; durableFrames = receipt.nextFrame;
    }).catch(error => { failure = error instanceof Error ? error : new Error(String(error)); throw failure; })
      .finally(() => { queuedFrames -= frames.length; });
    void uploads.catch(() => {});
    return uploads;
  }
  async function poll() {
    pollController = new AbortController();
    try { checkAuthority(await client.authority(AbortSignal.any([pollController.signal, AbortSignal.timeout(3000)]))); }
    catch (error) {
      const status = (error as { status?: number }).status;
      if (!closed && ([401, 403, 404].includes(status ?? 0) || error instanceof Error && error.message === "历史分支已变化，当前 Take 不能继续录制")) failure = error as Error;
    }
    finally { if (!closed) heartbeat = setTimeout(poll, 500); }
  }
  function appendFrame(timeUs: number | (() => number), authority: Omit<HistoryAuthority, "confirmedAt">) {
    checkAuthority(authority);
    const timestamp = typeof timeUs === "function" ? Math.max(lastTimeUs + 1, timeUs()) : timeUs;
    if (!Number.isSafeInteger(timestamp) || timestamp <= lastTimeUs) throw new Error("Take 采样时间必须递增");
    const eventSeq = Math.max(lastEventSeq, authority.headSeq);
    const frame = source.frame(nextFrame, timestamp, eventSeq, binding);
    buffer.push(frame); nextFrame++; lastTimeUs = timestamp; lastEventSeq = eventSeq;
    if (buffer.length >= segmentFrames) void flush();
  }
  return {
    async start() {
      if (id) throw new Error("Take 已开始");
      const world = await source.world();
      try { const authority = await client.authority(); await client.save(authority.cursor, world); }
      catch (error) { if ((error as { status?: number }).status !== 404) throw error; await client.initialize(world); }
      const authority = await client.authority();
      binding = source.binding(); fence = authority.cursor;
      const result = await client.takeStart(fence, fps, binding); id = result.id; previous = result.headDigest;
      void poll();
      return id;
    },
    async sample(timeUs: number | (() => number)) {
      if (!id || closed) throw new Error("Take 未录制或已经停止");
      if (failure) throw failure;
      const authority = client.confirmedAuthority();
      if (!authority || performance.now() - authority.confirmedAt > 5000 || queuedFrames + buffer.length >= segmentFrames * 4)
        throw Object.assign(new Error("权限确认或分段提交暂缓，已暂停采样"), { takeRetry: true });
      appendFrame(timeUs, authority);
    },
    async stop(interrupted = false, finalTimeUs?: () => number) {
      closed = true;
      clearTimeout(heartbeat); pollController?.abort();
      try { await uploads; } catch { interrupted = true; }
      let error = failure?.message ?? "";
      if (failure) interrupted = true;
      if (!interrupted && finalTimeUs) {
        try { appendFrame(finalTimeUs, await client.authority(AbortSignal.timeout(5000))); }
        catch (failure) { error = failure instanceof Error ? failure.message : String(failure); interrupted = true; }
      }
      try { await flush(); }
      catch (failure) { error = failure instanceof Error ? failure.message : String(failure); interrupted = true; }
      const info = await client.takeInfo(id);
      durableFrames = info.nextFrame;
      const result = await client.takeStop(id, durableFrames, interrupted);
      return { result, id, sampledFrames: nextFrame, committedFrames: durableFrames, uncommittedFrames: nextFrame - durableFrames, error };
    },
    state: () => ({ id, sampledFrames: nextFrame, committedFrames: durableFrames, bufferedFrames: buffer.length + queuedFrames, segments: segmentIndex, lastTimeUs, closed }),
  };
}

/** A two-segment LRU keeps random access bounded. Playback never invokes navigation or a policy. */
export async function createWorldTakeReader(client: WorldHistoryClient, takeId: string) {
  const info = await client.takeInfo(takeId);
  await readWorldSnapshot(info.header.world);
  if (info.header.format !== "ai-stage/take" || info.header.version !== 1 || !Number.isInteger(info.header.fps) || info.header.fps < 1 || info.header.fps > 60 || typeof info.header.binding !== "string" || info.header.binding.length > 32000000 || await snapshotDigest(info.header) !== info.headerDigest) throw new Error("Take 元数据无效");
  let frameCount = 0, digest = info.headerDigest, lastTime = -1;
  for (let i = 0; i < info.chunks.length; i++) {
    const chunk = info.chunks[i]!;
    if (chunk.chunkIndex !== i || chunk.previous !== digest || chunk.firstFrame !== frameCount || chunk.firstTimeUs <= lastTime || chunk.lastTimeUs < chunk.firstTimeUs || chunk.frameCount < 1 || chunk.frameCount > 600) throw new Error("Take 索引或哈希链不连续");
    frameCount += chunk.frameCount; digest = chunk.digest; lastTime = chunk.lastTimeUs;
  }
  if (frameCount !== info.nextFrame || info.nextSegment !== info.chunks.length || info.headDigest !== digest || lastTime !== info.lastTimeUs) throw new Error("Take 总索引不一致");
  const cache = new Map<number, RecordedTakeFrame[]>(), pending = new Map<number, Promise<RecordedTakeFrame[]>>();
  async function segment(index: number) {
    const cached = cache.get(index);
    if (cached) { cache.delete(index); cache.set(index, cached); return cached; }
    if (pending.has(index)) return pending.get(index)!;
    const task = (async () => {
      const chunk = info.chunks[index]; if (!chunk) throw new Error("Take 分段不存在");
      const decoded = await readTakeSegment(await client.takeChunk(takeId, index));
      if (decoded.segment.digest !== chunk.digest || decoded.segment.previous !== chunk.previous || decoded.segment.index !== index || decoded.segment.firstFrame !== chunk.firstFrame || decoded.frames.length !== chunk.frameCount || decoded.frames[0]!.timeUs !== chunk.firstTimeUs || decoded.frames.at(-1)!.timeUs !== chunk.lastTimeUs) throw new Error("Take 分段与索引不一致");
      cache.set(index, decoded.frames); while (cache.size > 2) cache.delete(cache.keys().next().value!);
      return decoded.frames;
    })().finally(() => pending.delete(index));
    pending.set(index, task); return task;
  }
  return {
    info,
    async voice() {
      const clips = [];
      for (const cue of info.voice ?? []) {
        const { audio, pcm, samples } = readVoiceAudio(await client.takeVoice(takeId, cue.id));
        const digest = [...new Uint8Array(await crypto.subtle.digest("SHA-256", pcm as Uint8Array<ArrayBuffer>))].map(byte => byte.toString(16).padStart(2, "0")).join("");
        if (digest !== cue.digest || samples !== cue.samples || !Number.isSafeInteger(cue.offsetUs) || cue.offsetUs < 0 || Math.round(samples * 1000000 / 16000) !== cue.durationUs) throw new Error("Take 语音片段与时间轴不匹配");
        clips.push({ cue, audio });
      }
      return clips;
    },
    async at(timeUs: number) {
      if (!info.nextFrame || !Number.isFinite(timeUs)) throw new Error("Take 尚无有效记录帧");
      let low = 0, high = info.chunks.length - 1;
      while (low < high) { const middle = Math.ceil((low + high) / 2); if (info.chunks[middle]!.firstTimeUs <= timeUs) low = middle; else high = middle - 1; }
      const frames = await segment(low);
      return frames.findLast(frame => frame.timeUs <= timeUs) ?? frames[0]!;
    },
    segment,
    cachedSegments: () => cache.size,
  };
}
