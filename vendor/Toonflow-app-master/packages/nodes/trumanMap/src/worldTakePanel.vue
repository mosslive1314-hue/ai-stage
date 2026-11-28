<template>
  <section class="worldTakePanel" aria-label="Take 录制与回看">
    <p v-if="message" role="status">{{ message }}</p>
    <a v-if="downloadLink" :href="downloadLink.url" download="takeEdited.mp4">下载成片</a>
    <p v-if="recording">录制中 · 已采样 {{ sampled }} 帧 · 已提交 {{ committed }} 帧 · 暂缓 {{ skipped }} 次</p>
    <div class="takeActions"><button v-if="!recording && !reviewing && !stopPending" type="button" :disabled="working || disabled" @click="start">开始录制</button><button v-if="recording || stopPending" type="button" :disabled="working" @click="stop(false)">结束并保存 Take</button><button type="button" :disabled="working || recording || reviewing" @click="refresh">刷新 Take</button></div>
    <label>Take<select v-model="selected" aria-label="选择 Take" :disabled="working || recording || reviewing"><option value="">选择记录</option><option v-for="take in takes" :key="take.id" :value="take.id">{{ take.createdAt }} · {{ take.frameCount }} 帧 · {{ take.status }}</option></select></label>
    <button v-if="!reviewing" type="button" :disabled="working || disabled || recording || !selected" @click="open">打开回看</button>
    <button v-if="!recording && selectedTake?.status === 'recording'" type="button" :disabled="working || disabled" @click="endInterrupted">结束未完成录制</button>
    <template v-if="reviewing">
      <p>{{ (timeUs / 1000000).toFixed(2) }} / {{ (reviewEndUs / 1000000).toFixed(2) }} 秒 · 第 {{ displayed + 1 }} 帧</p>
      <input type="range" aria-label="Take 回看时间" min="0" :max="reviewEndUs" step="1000" :value="timeUs" :disabled="working" @input="scrub" />
      <div class="takeActions"><button type="button" :disabled="working" @click="togglePlay">{{ playing ? '暂停回看' : '播放回看' }}</button><button type="button" :disabled="working" @click="close">退出回看</button></div>
      <template v-if="reader?.info.voice?.length">
        <label><input v-model="playVoice" type="checkbox" aria-label="回看时播放录入语音" @change="pausePlayback" />回看时播放录入语音（导演输入）</label>
        <ol aria-label="Take 语音时间轴"><li v-for="cue in reader.info.voice" :key="cue.id">{{ (cue.offsetUs / 1000000).toFixed(2) }} 秒起 · {{ (cue.durationUs / 1000000).toFixed(2) }} 秒 · {{ cue.actor }} · {{ timeUs >= cue.offsetUs && timeUs < cue.offsetUs + cue.durationUs ? '当前语音段' : '导演输入' }}</li></ol>
      </template>
      <label>导出尺寸<select v-model="exportWidth" aria-label="Take 导出尺寸" :disabled="working"><option :value="1280">720p</option><option :value="1920">1080p</option></select></label>
      <button type="button" :disabled="working || !createOutput" @click="exportProject">导出多机位工程与 MP4</button>
      <button type="button" :disabled="working || !createOutput" @click="exportVork">导出 vork 离线工程</button>
      <button v-if="exportController" type="button" @click="exportController.abort()">停止导出</button>
    </template>
  </section>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from "vue";
import type { WorldHistoryClient } from "./worldHistoryClient";
import type { RecordedTakeFrame, TakeHeader, TakeSummary } from "./worldTake";
import type { WorldSnapshot } from "./worldSnapshot";
import { createWorldTakeReader, createWorldTakeRecorder } from "./worldTakeSession";
import { exportRecordedTake, type TakeExportOutput } from "./worldTakeExport";
import type { CameraFraming, SceneCamera } from "./cameraDocument";
import { readVoiceAudio } from "./worldVoice";
import { exportTakeVork } from "./worldTakeVork";
import type { Object3D } from "three";
const props = defineProps<{ client: WorldHistoryClient; disabled: boolean; begin: () => Promise<void>; finish: () => void; captureWorld: () => Promise<WorldSnapshot>; binding: () => string; captureFrame: (index: number, timeUs: number, eventSeq: number, binding: string) => RecordedTakeFrame; preparePlayback: (header: TakeHeader) => Promise<void>; applyFrame: (frame: RecordedTakeFrame, binding: string) => void; restoreWorld: (world: WorldSnapshot) => Promise<void>; createOutput?: (takeId: string) => Promise<TakeExportOutput>; renderFrame: (framing: CameraFraming, width: number) => Promise<HTMLCanvasElement>; resolveCamera: (camera: SceneCamera, time: number) => CameraFraming; cloneScene: (binding: string) => Map<string, Object3D> }>();
const emit = defineEmits<{ mode: [value: "" | "recording" | "playback"]; clock: [value: { id: string; startedAt: number } | undefined] }>();
const takes = shallowRef<TakeSummary[]>([]), selected = ref(""), message = ref(""), working = ref(false), recording = ref(false), reviewing = ref(false), playing = ref(false);
const stopPending = ref(false);
const playVoice = ref(false);
let voiceContext: AudioContext | undefined, voiceBuffers: { offsetUs: number; buffer: AudioBuffer }[] = [], voiceSources: AudioBufferSourceNode[] = [];
let playbackVersion = 0;
function stopVoice() { for (const source of voiceSources) { try { source.stop(); } catch { /* Already ended. */ } source.disconnect(); } voiceSources = []; }
function pausePlayback() { playbackVersion++; playing.value = false; clearTimeout(timer); stopVoice(); }
const exportWidth = ref(1280), exportController = shallowRef<AbortController>();
const downloadLink = shallowRef<{ url: string; release: () => void }>();
function releaseDownload() { downloadLink.value?.release(); downloadLink.value = undefined; }
watch(selected, () => { releaseDownload(); if (!working.value) message.value = ""; }, { flush: "sync" });
const sampled = ref(0), committed = ref(0), skipped = ref(0), timeUs = ref(0), displayed = ref(-1);
const selectedTake = computed(() => takes.value.find(take => take.id === selected.value));
let recorder: ReturnType<typeof createWorldTakeRecorder> | undefined;
let reader: Awaited<ReturnType<typeof createWorldTakeReader>> | undefined;
const reviewEndUs = ref(0);
let previousWorld: WorldSnapshot | undefined, timer: ReturnType<typeof setTimeout> | undefined, sampleStart = 0, playStart = 0, seekVersion = 0, disposed = false;
let pendingSeek: Promise<void> | undefined, wantedTime = 0;
async function refresh() { try { takes.value = await props.client.takeList(); } catch (error) { message.value = error instanceof Error ? error.message : "Take 列表不可用"; } }
async function run(operation: () => Promise<void>, lock = true) {
  if (working.value) return; working.value = true; let started = false;
  try { if (lock) { await props.begin(); started = true; } await operation(); }
  catch (error) { message.value = error instanceof Error ? error.message : "Take 操作失败"; }
  finally { if (started) props.finish(); working.value = false; }
}
async function start() {
  await run(async () => {
    recorder = createWorldTakeRecorder(props.client, { world: props.captureWorld, binding: props.binding, frame: props.captureFrame });
    selected.value = await recorder.start(); sampled.value = committed.value = skipped.value = 0; sampleStart = performance.now();
    emit("clock", { id: selected.value, startedAt: sampleStart });
    recording.value = true; emit("mode", "recording"); message.value = "开始记录实际姿态；资源、灯光或机位改变时会停止当前 Take。";
  });
  if (recording.value) timer = setTimeout(sample, 0);
}
async function sample() {
  if (!recording.value || disposed) return;
  const started = performance.now();
  try {
    if (props.disabled) skipped.value++;
    else await recorder!.sample(() => Math.round((performance.now() - sampleStart) * 1000));
    sampled.value = recorder!.state().sampledFrames; committed.value = recorder!.state().committedFrames;
  } catch (error) {
    if ((error as { takeRetry?: boolean }).takeRetry) skipped.value++;
    else { message.value = error instanceof Error ? error.message : "Take 录制中断"; await stop(true); return; }
  }
  if (recording.value) timer = setTimeout(sample, Math.max(0, 100 - (performance.now() - started)));
}
async function stop(interrupted: boolean) {
  if (!recorder || working.value) return;
  clearTimeout(timer); recording.value = false; stopPending.value = true;
  emit("clock", undefined);
  await run(async () => {
    const result = await recorder!.stop(interrupted, () => Math.round((performance.now() - sampleStart) * 1000)); sampled.value = result.sampledFrames; committed.value = result.committedFrames;
    message.value = `${interrupted || result.error ? "录制中断" : "Take 已保存"}：${result.committedFrames} 帧已落盘${result.uncommittedFrames ? `，${result.uncommittedFrames} 帧未提交` : ""}${result.error ? `；${result.error}` : ""}`;
    stopPending.value = false; emit("mode", ""); await refresh();
  }, false);
}
async function seek(value: number) {
  wantedTime = value; const version = ++seekVersion;
  if (pendingSeek) { await pendingSeek; if (version !== seekVersion) return; }
  const task = (async () => {
    const frame = await reader!.at(wantedTime);
    if (version !== seekVersion || disposed) return;
    props.applyFrame(frame, reader!.info.header.binding); displayed.value = frame.index; timeUs.value = value;
  })();
  pendingSeek = task;
  try { await task; } finally { if (pendingSeek === task) pendingSeek = undefined; }
}
async function open() {
  await run(async () => {
    const next = await createWorldTakeReader(props.client, selected.value); if (!next.info.nextFrame) throw new Error("该 Take 尚无已提交帧");
    const clips = await next.voice(); voiceBuffers = [];
    if (clips.length) {
      voiceContext ??= new AudioContext({ sampleRate: 16000 });
      for (const { cue, audio } of clips) {
        const { pcm, samples } = readVoiceAudio(audio), data = new DataView(pcm.buffer), buffer = voiceContext.createBuffer(1, samples, 16000), channel = buffer.getChannelData(0);
        for (let i = 0; i < samples; i++) channel[i] = data.getFloat32(i * 4, true);
        voiceBuffers.push({ offsetUs: cue.offsetUs, buffer });
      }
    }
    const first = await next.at(0); previousWorld = await props.captureWorld();
    try { await props.preparePlayback(next.info.header); props.applyFrame(first, next.info.header.binding); }
    catch (error) { await props.restoreWorld(previousWorld); throw error; }
    reader = next; reviewEndUs.value = Math.max(next.info.lastTimeUs, ...(next.info.voice ?? []).map(cue => cue.offsetUs + cue.durationUs)); reviewing.value = true; timeUs.value = 0; displayed.value = first.index; emit("mode", "playback"); message.value = "回看实际记录；退出后返回回看前的运行现场。";
  });
}
async function close() {
  pausePlayback(); seekVersion++;
  await run(async () => { if (pendingSeek) await pendingSeek; await props.restoreWorld(previousWorld!); reviewing.value = false; reader = undefined; previousWorld = undefined; emit("mode", ""); message.value = "已返回回看前的世界。"; }, false);
}
function scrub(event: Event) { pausePlayback(); void seek(Number((event.target as HTMLInputElement).value)).catch(error => { message.value = String(error); }); }
async function togglePlay() {
  if (playing.value) { pausePlayback(); return; }
  const version = ++playbackVersion;
  if (playVoice.value && voiceContext) { try { await voiceContext.resume(); } catch (error) { message.value = `语音播放不可用：${String(error)}`; return; } }
  if (version !== playbackVersion || !reviewing.value || disposed) return;
  playing.value = true; clearTimeout(timer);
  if (timeUs.value >= reviewEndUs.value) timeUs.value = 0;
  if (playVoice.value && voiceContext) for (const clip of voiceBuffers) {
    const offset = Math.max(0, (timeUs.value - clip.offsetUs) / 1000000), delay = Math.max(0, (clip.offsetUs - timeUs.value) / 1000000);
    if (offset >= clip.buffer.duration) continue;
    const source = voiceContext.createBufferSource(); source.buffer = clip.buffer; source.connect(voiceContext.destination); source.start(voiceContext.currentTime + delay, offset); voiceSources.push(source);
  }
  playStart = performance.now() - timeUs.value / 1000; void play(version);
}
async function play(version: number) {
  if (!playing.value || disposed || version !== playbackVersion) return;
  try { await seek(Math.min(reviewEndUs.value, Math.round((performance.now() - playStart) * 1000))); }
  catch (error) { pausePlayback(); message.value = String(error); return; }
  if (version !== playbackVersion) return;
  if (timeUs.value >= reviewEndUs.value) { pausePlayback(); return; }
  timer = setTimeout(() => play(version), 30);
}
async function endInterrupted() { await run(async () => { const info = await props.client.takeInfo(selected.value); await props.client.takeStop(selected.value, info.nextFrame, true); await refresh(); message.value = "已保留此前完整提交的分段，并结束中断录制。"; }); }
async function exportProject() {
  pausePlayback(); seekVersion++;
  await run(async () => {
    releaseDownload();
    if (pendingSeek) await pendingSeek;
    const output = await props.createOutput!(reader!.info.id); exportController.value = new AbortController();
    let jobId = "";
    try {
      await exportRecordedTake(reader!, { apply: props.applyFrame, capture: props.renderFrame, resolve: props.resolveCamera }, output, { width: exportWidth.value, signal: exportController.value.signal, progress: value => { message.value = value; } });
      message.value = `多机位视频与 OpenFilm 初剪工程已保存：${output.directory}`;
      if (output.absoluteDirectory) {
        exportController.value.signal.throwIfAborted();
        let job = await props.client.filmStart(reader!.info.id, output.absoluteDirectory); jobId = job.id;
        while (job.status === "running") { message.value = "多机位已完成，正在输出 OpenFilm 成片…"; await new Promise(resolve => setTimeout(resolve, 1000)); exportController.value.signal.throwIfAborted(); job = await props.client.filmStatus(jobId); }
        if (job.status !== "complete") throw new Error(job.error || `成片任务${job.status}`);
        downloadLink.value = await output.fileUrl?.(job.output);
        message.value = `成片已完成：${output.directory}/${job.output}`;
      }
    } catch (error) { if (jobId && exportController.value?.signal.aborted) await props.client.filmCancel(jobId); throw new Error(`导出未完成，已写入文件保留在 ${output.directory}：${String(error)}`); }
    finally { exportController.value = undefined; await seek(timeUs.value); }
  }, false);
}
onMounted(refresh);
async function exportVork() {
  pausePlayback(); seekVersion++;
  await run(async () => {
    if (pendingSeek) await pendingSeek;
    const output = await props.createOutput!(reader!.info.id); exportController.value = new AbortController();
    try {
      await exportTakeVork(reader!, { clone: props.cloneScene, apply: props.applyFrame, camera: props.resolveCamera }, output, { width: exportWidth.value, signal: exportController.value.signal, progress: value => { message.value = value; } });
      message.value = `vork 离线工程已保存：${output.directory}/vorkScene.json（尚未渲染）`;
    } catch (error) { message.value = `vork 工程导出未完成，已写入文件保留在 ${output.directory}：${String(error)}`; }
    finally { exportController.value = undefined; await seek(timeUs.value); }
  }, false);
}
onBeforeUnmount(() => { disposed = true; seekVersion++; pausePlayback(); void voiceContext?.close(); emit("clock", undefined); exportController.value?.abort(); releaseDownload(); });
</script>

<style scoped lang="scss">
.worldTakePanel { display: grid; gap: 10px; font-size: 12px; max-height: 70vh; overflow: auto;
  p { margin: 0; line-height: 1.6; } label { display: grid; gap: 5px; } input, select { width: 100%; box-sizing: border-box; }
  select, button { border: 1px solid var(--el-border-color); border-radius: 5px; padding: 6px 9px; color: var(--el-text-color-primary); background: var(--el-fill-color-light); }
  button { cursor: pointer; &:disabled { opacity: .45; cursor: default; } } .takeActions { display: flex; gap: 8px; }
}
</style>
