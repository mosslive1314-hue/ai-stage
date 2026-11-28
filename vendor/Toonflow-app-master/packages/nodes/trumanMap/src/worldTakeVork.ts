import { AnimationClip, Group, InterpolateDiscrete, NumberKeyframeTrack, Object3D, PerspectiveCamera, QuaternionKeyframeTrack, Vector3, VectorKeyframeTrack } from "three";
import { GLTFExporter } from "three/addons/exporters/GLTFExporter.js";
import type { KeyframeTrack } from "three";
import { createSceneCamera, filmFormats, getFilmSize, type CameraFraming, type SceneCamera } from "./cameraDocument";
import type { RecordedTakeFrame } from "./worldTake";
import type { createWorldTakeReader } from "./worldTakeSession";
import type { TakeExportOutput } from "./worldTakeExport";
import { readVoiceAudio, voiceWav } from "./worldVoice";

/** Export observed poses and the actual loaded meshes; no policy, navigation or primitive reconstruction. */
export async function exportTakeVork(reader: Awaited<ReturnType<typeof createWorldTakeReader>>, target: {
  clone: (binding: string) => Map<string, Object3D>;
  apply: (frame: RecordedTakeFrame, binding: string) => void;
  camera: (camera: SceneCamera, time: number) => CameraFraming;
}, output: TakeExportOutput, options: { width: number; signal?: AbortSignal; progress?: (text: string) => void }) {
  const { info } = reader, scene = info.header.world.payload.scene;
  if (!info.nextFrame || info.status === "recording") throw new Error("请先结束 Take 再导出 vork 工程");
  if (scene.terrain) throw new Error("当前 vork 出口尚未包含地形，请使用无地形 Take");
  const first = await reader.at(0), count = first.roots.reduce((sum, root) => sum + root.nodes.length, 0);
  // ACT: A GLB is assembled in memory; bound this first implementation rather than exhausting the editor heap.
  if (info.nextFrame > 3600 || count * info.nextFrame > 500000) throw new Error("当前 vork 出口最多 3600 帧、50 万个节点姿态，请缩短 Take 后导出");
  const frames: RecordedTakeFrame[] = [];
  for (let index = 0; index < info.chunks.length; index++) { options.signal?.throwIfAborted(); frames.push(...await reader.segment(index)); }
  if (frames.some(frame => frame.roots.length !== first.roots.length || frame.roots.some((root, index) => root.id !== first.roots[index]!.id))) throw new Error("Take 记录根的顺序或身份发生变化");
  const voice = await reader.voice(), endUs = Math.max(info.lastTimeUs, ...voice.map(value => value.cue.offsetUs + value.cue.durationUs));
  const renderFrames = Math.ceil(endUs * info.header.fps / 1000000) + 1, duration = renderFrames / info.header.fps;
  const times = frames.map(frame => Math.fround(frame.timeUs / 1000000));
  if (times.some((time, index) => index && time <= times[index - 1]!)) throw new Error("Take 时间间隔小于 GLB 浮点时间精度，无法无歧义导出");
  target.apply(first, info.header.binding);
  const roots = target.clone(info.header.binding), model = new Group(), tracks: KeyframeTrack[] = [], bindings = [];
  let serial = 0;
  const keyTimes = times[0]! > 0 ? [0, ...times, duration] : [...times, duration];
  for (let rootIndex = 0; rootIndex < first.roots.length; rootIndex++) {
    const root = first.roots[rootIndex]!, source = roots.get(root.id); if (!source) throw new Error("Take 模型根绑定缺失"); model.add(source);
    for (let nodeIndex = 0; nodeIndex < root.nodes.length; nodeIndex++) {
      options.signal?.throwIfAborted();
      const saved = root.nodes[nodeIndex]!; let node = source;
      for (const part of saved.path) { node = node.children[part]!; if (!node) throw new Error("Take 模型节点路径缺失"); }
      if (node.type !== saved.type || node.name !== saved.name) throw new Error("Take 模型节点身份不匹配");
      const observed = frames.map(frame => frame.roots[rootIndex]?.nodes[nodeIndex]);
      if (observed.some(value => !value || value.name !== saved.name || value.type !== saved.type || value.path.join("/") !== saved.path.join("/"))) throw new Error("Take 模型拓扑发生变化");
      if (observed.some(value => value!.visible !== saved.visible)) throw new Error("当前 GLB 出口不支持录制中切换节点可见性");
      node.position.fromArray(saved.position); node.quaternion.fromArray(saved.quaternion); node.scale.fromArray(saved.scale); node.visible = saved.visible; node.matrixAutoUpdate = true; node.updateMatrix();
      if (saved.morph && "morphTargetInfluences" in node) node.morphTargetInfluences = [...saved.morph];
      node.userData = { stageRoot: root.id, stagePath: saved.path }; node.name = `takeNode${serial++}`;
      bindings.push({ root: root.id, path: saved.path, name: node.name, type: saved.type });
      let visible = true; for (let parent: Object3D | null = node; parent && parent !== model; parent = parent.parent) visible &&= parent.visible;
      if (!visible) continue;
      for (const [property, field, Track] of [["position", "position", VectorKeyframeTrack], ["quaternion", "quaternion", QuaternionKeyframeTrack], ["scale", "scale", VectorKeyframeTrack], ["morphTargetInfluences", "morph", NumberKeyframeTrack]] as const) {
        const values = observed.map(value => value![field]); if (!values[0]) continue;
        if (values.some(value => !value || value.length !== values[0]!.length)) throw new Error("Take 形态通道数量不一致");
        const changed = values.some(value => value!.some((component, index) => component !== values[0]![index]));
        if (!changed && tracks.length) continue;
        const samples = times[0]! > 0 ? [values[0]!, ...values as number[][], values.at(-1)!] : [...values as number[][], values.at(-1)!];
        tracks.push(new Track(`${node.uuid}.${property}`, keyTimes, samples.flat(), InterpolateDiscrete));
      }
    }
  }
  model.updateMatrixWorld(true);
  const clip = new AnimationClip("RecordedTake", duration, tracks);
  options.progress?.("正在导出实际几何与记录姿态…"); options.signal?.throwIfAborted();
  const glb = await new GLTFExporter().parseAsync(model, { binary: true, onlyVisible: true, animations: [clip] });
  if (!(glb instanceof ArrayBuffer)) throw new Error("GLB 导出未返回二进制");
  await output.write("assets/recordedTake.glb", new Blob([glb], { type: "model/gltf-binary" }));
  const aspect = filmFormats[scene.film?.format ?? "16:9"], size = getFilmSize(options.width, aspect);
  const cameras = scene.cameras?.filter(camera => camera.enabled !== false) ?? [];
  if (!cameras.length) cameras.push(createSceneCamera("takeView", "重拍机位", { position: scene.view.position, target: scene.view.target, focalLength: 35 }));
  if (cameras.length > 8) throw new Error("一次最多导出 8 个机位");
  const nodes: unknown[] = [{ type: "asset", name: "recordedStage", file: "assets/recordedTake.glb" }, { type: "light", shape: "rectangle", translation: [3, 6, 4], target: [0, 0, 0], energy: 1800, size: 5 }];
  const cameraTracks: unknown[] = [], view = new PerspectiveCamera(), cameraKeys = cameras.map(() => ({ position: [] as unknown[], rotation: [] as unknown[], lens: [] as unknown[] }));
  for (let index = 0; index < renderFrames; index++) {
    options.signal?.throwIfAborted(); const time = index / info.header.fps, frame = await reader.at(Math.round(time * 1000000)); target.apply(frame, info.header.binding);
    cameras.forEach((camera, cameraIndex) => {
      const pose = target.camera(camera, frame.filmTime), keys = cameraKeys[cameraIndex]!;
      view.position.set(pose.position.x, pose.position.y, pose.position.z); view.up.set(0, 1, 0); view.lookAt(new Vector3(pose.target.x, pose.target.y, pose.target.z)); view.rotateZ(-(pose.roll ?? 0) * Math.PI / 180);
      keys.position.push([time, view.position.toArray()]); keys.rotation.push([time, view.quaternion.toArray()]); keys.lens.push([time, pose.focalLength]);
    });
  }
  const materials: Record<string, unknown> = {};
  cameras.forEach((camera, index) => {
    const name = `camera${index + 1}`, keys = cameraKeys[index]!;
    const optics = `cameraOptics${index + 1}`;
    materials[optics] = { program: "std/camera", inputs: { lens: (keys.lens[0] as any)[1], sensor_width: 36 * Math.min(aspect, 1) } };
    nodes.push({ type: "camera", name, translation: (keys.position[0] as any)[1], rotation: (keys.rotation[0] as any)[1], material: optics });
    cameraTracks.push({ path: ["nodes", name, "translation"], interpolation: "STEP", keys: keys.position }, { path: ["nodes", name, "rotation"], interpolation: "STEP", keys: keys.rotation }, { path: ["materials", optics, "inputs", "lens"], interpolation: "STEP", keys: keys.lens });
  });
  const cuts = cameras.map((camera, index) => ({ cameraId: camera.id, cameraName: `camera${index + 1}`, start: Math.floor(renderFrames * index / cameras.length) / info.header.fps, end: Math.floor(renderFrames * (index + 1) / cameras.length) / info.header.fps }));
  cameraTracks.push({ path: ["render", "camera"], interpolation: "STEP", keys: cuts.map(cut => [cut.start, cut.cameraName]) });
  const project = { version: 2, nodes, materials, animation: [{ clip: { target: "recordedStage", name: "RecordedTake" } }, { tracks: cameraTracks }], render: { camera: "camera1", resolution: [size.width, size.height], fps: info.header.fps, duration, background: [.6, .65, .7] } };
  const voiceCues = [];
  for (let index = 0; index < voice.length; index++) { const { cue, audio } = voice[index]!, path = `assets/voiceInput${index + 1}.wav`; await output.write(path, new Blob([voiceWav(readVoiceAudio(audio).pcm)], { type: "audio/wav" })); voiceCues.push({ ...cue, path, taskRequestId: cue.id, mixedIntoFilm: false }); }
  const manifest = { format: "ai-stage/take-vork", version: 1, takeId: info.id, branch: info.branch, headerDigest: info.headerDigest, headDigest: info.headDigest, sourceFrames: info.nextFrame, frames: renderFrames, fps: info.header.fps, duration, width: size.width, height: size.height, glbBytes: glb.byteLength, animationTracks: tracks.length, bindings, cuts, voiceCues, samplePolicy: "STEP observed poses; hold first before first sample; float32 GLB times", limitations: ["Standard glTF geometry, skins and material conversion; no pixel-equivalence claim", "Lighting/background replaced with documented offline defaults", "Terrain, changing visibility, weather, particles and custom shader effects are not reproduced", "Director input is exported separately and is not character dialogue", "Local offline rendering only; hosted rendering requires separate licensing authorization"] };
  await output.write("manifest.json", new Blob([JSON.stringify(manifest, null, 2)], { type: "application/json" }));
  await output.write("vorkScene.json", new Blob([JSON.stringify(project, null, 2)], { type: "application/json" }));
  return manifest;
}
