import { createPrevisRecorder } from "./previsVideo";
import { cameraTrackSchema, createSceneCamera, filmFormats, getFilmSize, sampleSceneCamera, type CameraFraming, type SceneCamera } from "./cameraDocument";
import type { RecordedTakeFrame } from "./worldTake";
import type { createWorldTakeReader } from "./worldTakeSession";
import { readVoiceAudio, voiceWav } from "./worldVoice";

export type TakeExportOutput = { directory: string; absoluteDirectory?: string; write: (path: string, file: Blob) => Promise<void>; fileUrl?: (name: string) => Promise<{ url: string; release: () => void } | undefined> };
/** Stream each <=30s camera part to the workspace. Encoded movies are not retained as one giant ZIP. */
export async function exportRecordedTake(reader: Awaited<ReturnType<typeof createWorldTakeReader>>, target: { apply: (frame: RecordedTakeFrame, binding: string) => void; capture: (framing: CameraFraming, width: number) => Promise<HTMLCanvasElement>; resolve?: (camera: SceneCamera, time: number) => CameraFraming }, output: TakeExportOutput, options: { width?: number; cameras?: SceneCamera[]; cameraClock?: "take" | "recorded"; signal?: AbortSignal; progress?: (message: string) => void } = {}) {
  const { info } = reader, source = info.header.world.payload.scene, fps = info.header.fps, width = options.width ?? 1280;
  const voice = await reader.voice(), voiceCues = [];
  for (let index = 0; index < voice.length; index++) {
    const { cue, audio } = voice[index]!, path = `assets/voiceInput${index + 1}.wav`;
    await output.write(path, new Blob([voiceWav(readVoiceAudio(audio).pcm)], { type: "audio/wav" }));
    voiceCues.push({ ...cue, path, taskId: cue.id, mixedIntoFilm: false });
  }
  if (!info.nextFrame || !Number.isInteger(fps) || fps < 1 || fps > 60 || !Number.isFinite(width) || width < 320 || width > 1920) throw new Error("Take 没有有效帧，或导出尺寸无效");
  const cameras = (options.cameras ?? (source.cameras?.length ? source.cameras.filter(camera => camera.enabled !== false) : [createSceneCamera("takeView", "重拍机位", { position: source.view.position, target: source.view.target, focalLength: 35 })])).map(camera => cameraTrackSchema.parse(camera));
  if (!cameras.length || cameras.length > 8 || new Set(cameras.map(camera => camera.id)).size !== cameras.length) throw new Error("一次请选择 1 至 8 个不同机位导出");
  const { width: outputWidth, height: outputHeight } = getFilmSize(width, filmFormats[source.film?.format ?? "16:9"]);
  const endUs = Math.max(info.lastTimeUs, ...voiceCues.map(cue => cue.offsetUs + cue.durationUs));
  const frames = Math.ceil(endUs * fps / 1000000) + 1, duration = frames / fps, partFrames = fps * 30;
  const parts: { cameraId: string; cameraName: string; path: string; start: number; end: number; frames: number; bytes: number }[] = [];
  for (let cameraIndex = 0; cameraIndex < cameras.length; cameraIndex++) {
    const camera = cameras[cameraIndex]!;
    for (let first = 0, partIndex = 1; first < frames; first += partFrames, partIndex++) {
      options.signal?.throwIfAborted();
      const count = Math.min(partFrames, frames - first), recorder = await createPrevisRecorder(outputWidth, outputHeight, fps);
      try {
        for (let index = 0; index < count; index++) {
          options.signal?.throwIfAborted();
          const frame = await reader.at(Math.round((first + index) * 1000000 / fps));
          target.apply(frame, info.header.binding);
          const cameraTime = options.cameraClock === "take" ? (first + index) / fps : frame.filmTime;
          const canvas = await target.capture(target.resolve?.(camera, cameraTime) ?? sampleSceneCamera(camera, cameraTime), width);
          await recorder.add(canvas, index);
          options.progress?.(`机位 ${cameraIndex + 1}/${cameras.length} · 帧 ${first + index + 1}/${frames}`);
        }
        const video = await recorder.finish();
        const path = `assets/camera${cameraIndex + 1}Part${partIndex}.${video.extension}`;
        options.signal?.throwIfAborted(); await output.write(path, video.blob);
        parts.push({ cameraId: camera.id, cameraName: camera.name, path, start: first / fps, end: (first + count) / fps, frames: count, bytes: video.blob.size });
      } catch (error) { recorder.close(); throw error; }
    }
  }
  // An editable first cut: equal, frame-aligned coverage from each selected camera.
  const cuts = cameras.map((camera, index) => ({ cameraId: camera.id, start: Math.floor(frames * index / cameras.length) / fps, end: Math.floor(frames * (index + 1) / cameras.length) / fps }));
  const clips: { path: string; sourceIn: number; sourceOut: number; at: number }[] = [];
  for (const cut of cuts) for (const part of parts.filter(part => part.cameraId === cut.cameraId)) {
    const start = Math.max(cut.start, part.start), end = Math.min(cut.end, part.end);
    if (end > start) clips.push({ path: part.path, sourceIn: start - part.start, sourceOut: end - part.start, at: start });
  }
  const decimal = (value: number) => Number(value.toFixed(6));
  const film = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=${outputWidth}, height=${outputHeight}"><style>html,body{margin:0;background:#000}video{width:100%;height:100%;object-fit:contain}</style></head><body><section>${clips.map((clip, index) => `<video id="takeCamera${index + 1}" src="${clip.path}#t=${decimal(clip.sourceIn)},${decimal(clip.sourceOut)}" at="${decimal(clip.at)}" title="Take camera ${index + 1}"></video>`).join("")}</section></body></html>`;
  const manifest = { format: "ai-stage/take-export", version: 1, takeId: info.id, branch: info.branch, sourceStatus: info.status, headerDigest: info.headerDigest, headDigest: info.headDigest, fps, width: outputWidth, height: outputHeight, frames, duration, samplePolicy: "previous-observation; hold-first-before-first-sample", cameraClock: options.cameraClock ?? "recorded", parts, cuts, clips, voiceCues };
  await output.write("manifest.json", new Blob([JSON.stringify(manifest, null, 2)], { type: "application/json" }));
  // The project entry appears only after all media and provenance have been written successfully.
  await output.write("film.html", new Blob([film], { type: "text/html" }));
  return manifest;
}
