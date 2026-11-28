<template>
  <fieldset class="actorVoiceInput" :disabled="disabled && !recording">
    <legend>语音指令</legend>
    <p>点击后才使用麦克风，最多录入 15 秒；结束后可提交给 Sage。当前为录完再处理，尚非实时双工。</p>
    <button v-if="!recording" type="button" :disabled="busy" @click="start">录入语音指令</button>
    <button v-else type="button" @click="stop">结束语音录入</button>
    <label>或选择录音<input type="file" accept="audio/*" aria-label="选择角色语音指令" :disabled="busy || recording" @change="upload" /></label>
    <p v-if="message" role="status">{{ message }}</p>
  </fieldset>
</template>
<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from "vue";
import type { VoiceAudio } from "./worldVoice";
const props = defineProps<{ disabled: boolean; binding: string }>();
const emit = defineEmits<{ captured: [value: { audio: VoiceAudio; startedAt: number; source: "microphone" | "file"; binding: string }]; active: [value: boolean] }>();
const recording = ref(false), busy = ref(false), message = ref("");
let recorder: MediaRecorder | undefined, stream: MediaStream | undefined, timer: ReturnType<typeof setTimeout> | undefined, disposed = false, version = 0;
function release() { clearTimeout(timer); stream?.getTracks().forEach(track => track.stop()); stream = undefined; recording.value = false; emit("active", false); }
function cancel() { version++; if (recorder?.state === "recording") recorder.stop(); release(); }
watch(() => props.binding, cancel);
watch(() => props.disabled, value => { if (value) cancel(); });
async function decode(blob: Blob, startedAt: number, source: "microphone" | "file", binding: string, current: number) {
  busy.value = true; emit("active", true);
  const context = new AudioContext({ sampleRate: 16000 });
  try {
    const input = await context.decodeAudioData(await blob.arrayBuffer());
    if (input.duration < .25 || input.duration > 15.25) throw new Error("请选择 0.25–15 秒的录音");
    const count = Math.min(240000, Math.round(input.duration * 16000));
    const render = new OfflineAudioContext(1, count, 16000), sourceNode = render.createBufferSource();
    sourceNode.buffer = input; sourceNode.connect(render.destination); sourceNode.start();
    const buffer = (await render.startRendering()).getChannelData(0), pcm = new Uint8Array(buffer.length * 4), view = new DataView(pcm.buffer);
    for (let i = 0; i < buffer.length; i++) view.setFloat32(i * 4, Math.max(-1, Math.min(1, buffer[i]!)), true);
    let data = ""; for (let i = 0; i < pcm.length; i += 8192) data += String.fromCharCode(...pcm.subarray(i, i + 8192));
    if (!disposed && current === version && binding === props.binding && !props.disabled) { emit("captured", { audio: { format: "pcm-f32le", sampleRate: 16000, data: btoa(data) }, startedAt, source, binding }); message.value = `已录入 ${(count / 16000).toFixed(2)} 秒，尚未执行。`; }
  } finally { await context.close(); busy.value = false; emit("active", false); }
}
async function start() {
  if (props.disabled || busy.value || recording.value) return;
  const current = ++version, binding = props.binding; busy.value = true; message.value = "等待麦克风授权…";
  try {
    const next = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true }, video: false });
    if (disposed || current !== version || props.disabled || binding !== props.binding) { next.getTracks().forEach(track => track.stop()); return; }
    stream = next; const chunks: Blob[] = []; recorder = new MediaRecorder(next);
    const startedAt = performance.now();
    recorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
    recorder.onstop = () => { release(); if (current === version && !disposed) void decode(new Blob(chunks, { type: recorder!.mimeType }), startedAt, "microphone", binding, current).catch(error => { message.value = String(error); }); };
    recorder.onerror = () => { cancel(); message.value = "录音失败，请检查麦克风权限或选择录音文件。"; };
    recorder.start(); recording.value = true; emit("active", true); timer = setTimeout(stop, 14500); message.value = "正在录入…";
  } catch (error) { release(); message.value = error instanceof Error ? error.message : "麦克风不可用"; }
  finally { busy.value = false; }
}
function stop() { if (recorder?.state === "recording") recorder.stop(); }
async function upload(event: Event) {
  const input = event.target as HTMLInputElement, file = input.files?.[0]; input.value = "";
  if (!file || file.size > 16000000) { message.value = "请选择小于 16MB 的录音。"; return; }
  const current = ++version;
  try { await decode(file, performance.now(), "file", props.binding, current); }
  catch (error) { message.value = error instanceof Error ? error.message : "录音无法解码"; }
}
onBeforeUnmount(() => { disposed = true; cancel(); });
</script>
<style scoped>
.actorVoiceInput { display: grid; gap: 8px; margin: 0; min-width: 0; }
</style>
