import { z } from "@toonflow/nodes-scaffold/runtime";
import { canonicalSnapshotJson, snapshotDigest } from "./worldSnapshot";
import { sceneTimeSchema } from "./sceneValidation";
import type { WorldSnapshot } from "./worldSnapshot";
import type { TakeVoiceCue } from "./worldVoice";
const number = z.number().finite();
const integer = number.int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const vector = z.tuple([number, number, number]);
const node = z.strictObject({ path: z.array(integer.max(20000)).max(128), name: z.string().max(512), type: z.string().max(128), position: vector, quaternion: z.tuple([number, number, number, number]).refine(value => Math.abs(Math.hypot(...value) - 1) < .001), scale: vector, visible: z.boolean(), morph: z.array(number).max(4096).optional() });
export const recordedTakeFrameSchema = z.strictObject({ index: integer, timeUs: integer, eventSeq: integer, worldTime: sceneTimeSchema, animationTime: number.nonnegative(), filmTime: number.nonnegative(), roots: z.array(z.strictObject({ id: z.string().min(1).max(1024), nodes: z.array(node).min(1).max(50000) })).max(25000) });
export type RecordedTakeFrame = z.infer<typeof recordedTakeFrameSchema>;
export type TakeHeader = { format: "ai-stage/take"; version: 1; fps: number; binding: string; checkpointId: string; world: WorldSnapshot };
export type TakeSummary = { id: string; branch: string; status: string; frameCount: number; segmentCount: number; lastTimeUs: number; createdAt: string };
export type TakeInfo = { id: string; branch: string; generation: number; status: string; nextFrame: number; nextSegment: number; lastTimeUs: number; header: TakeHeader; headerDigest: string; headDigest: string; voice?: TakeVoiceCue[]; chunks: { chunkIndex: number; firstFrame: number; frameCount: number; firstTimeUs: number; lastTimeUs: number; digest: string; previous: string | null; bytes: number }[] };
type Patch = { path: (string | number)[]; remove?: true; value?: unknown };
export type TakeSegment = { format: "ai-stage/take-segment"; version: 1; index: number; previous: string | null; firstFrame: number; frames: ({ key: RecordedTakeFrame } | { delta: Patch[] })[]; digest: string };

function differences(before: any, after: any, path: (string | number)[] = [], patches: Patch[] = []): Patch[] {
  if (before === after) return patches;
  if (!before || !after || typeof before !== "object" || typeof after !== "object" || Array.isArray(before) !== Array.isArray(after) || Array.isArray(after) && before.length !== after.length) { patches.push({ path, value: after }); return patches; }
  for (const key of Object.keys(before)) if (!Object.hasOwn(after, key)) patches.push({ path: [...path, Array.isArray(before) ? Number(key) : key], remove: true });
  for (const key of Object.keys(after)) differences(before[key], after[key], [...path, Array.isArray(after) ? Number(key) : key], patches);
  return patches;
}
function applyPatches(input: RecordedTakeFrame, patches: Patch[]) {
  let result = structuredClone(input);
  if (!Array.isArray(patches) || patches.length > 250000) throw new Error("Take 差分数量无效");
  for (const patch of patches) {
    if (!Array.isArray(patch.path) || patch.path.length > 256 || patch.path.some(key => typeof key !== "string" && (!Number.isSafeInteger(key) || key < 0) || ["__proto__", "prototype", "constructor"].includes(String(key)))) throw new Error("Take 差分路径无效");
    if (!patch.path.length) { if (patch.remove) throw new Error("不能删除 Take 帧根节点"); result = structuredClone(patch.value) as RecordedTakeFrame; continue; }
    let target: any = result;
    for (const key of patch.path.slice(0, -1)) { if (!target || typeof target !== "object" || !Object.hasOwn(target, key)) throw new Error("Take 差分引用不存在"); target = target[key]; }
    const key = patch.path.at(-1)!;
    if (!target || typeof target !== "object" || Array.isArray(target) && (typeof key !== "number" || key >= target.length || patch.remove)) throw new Error("Take 差分目标无效");
    if (patch.remove) delete target[key]; else if (Object.hasOwn(patch, "value")) target[key] = structuredClone(patch.value); else throw new Error("Take 差分缺少内容");
  }
  return result;
}
export async function createTakeSegment(index: number, previous: string | null, frames: RecordedTakeFrame[]): Promise<TakeSegment> {
  if (!frames.length || frames.length > 600) throw new Error("Take 分段帧数无效");
  const normalized = JSON.parse(JSON.stringify(frames)) as RecordedTakeFrame[];
  const payload = { format: "ai-stage/take-segment" as const, version: 1 as const, index, previous, firstFrame: normalized[0]!.index, frames: normalized.map((frame, i) => i ? { delta: differences(normalized[i - 1], frame) } : { key: frame }) };
  const segment = { ...payload, digest: await snapshotDigest(payload) };
  await readTakeSegment(segment);
  return segment;
}
export async function readTakeSegment(input: unknown): Promise<{ segment: TakeSegment; frames: RecordedTakeFrame[] }> {
  const text = typeof input === "string" ? input : JSON.stringify(input);
  if (text.length > 64000000) throw new Error("Take 分段过大");
  const value = z.strictObject({ format: z.literal("ai-stage/take-segment"), version: z.literal(1), index: integer, previous: z.string().regex(/^[a-f0-9]{64}$/).nullable(), firstFrame: integer, frames: z.array(z.union([z.strictObject({ key: z.unknown() }), z.strictObject({ delta: z.array(z.unknown()).max(250000) })])).min(1).max(600), digest: z.string().regex(/^[a-f0-9]{64}$/) }).parse(JSON.parse(text));
  const { digest, ...payload } = value;
  if (await snapshotDigest(payload) !== digest) throw new Error("Take 分段校验和不匹配");
  const frames: RecordedTakeFrame[] = [];
  for (let i = 0; i < value.frames.length; i++) {
    const encoded = value.frames[i]!;
    if (i === 0 && !("key" in encoded) || i > 0 && !("delta" in encoded)) throw new Error("Take 关键帧顺序无效");
    const frame = recordedTakeFrameSchema.parse("key" in encoded ? encoded.key : applyPatches(frames[i - 1]!, encoded.delta as Patch[]));
    const previous = frames.at(-1);
    if (frame.index !== value.firstFrame + i || previous && (frame.timeUs <= previous.timeUs || frame.eventSeq < previous.eventSeq)) throw new Error("Take 帧索引或时间不连续");
    const ids = new Set<string>(); let nodes = 0;
    for (const root of frame.roots) {
      if (ids.has(root.id)) throw new Error("Take 物体 ID 重复"); ids.add(root.id); nodes += root.nodes.length;
      if (new Set(root.nodes.map(node => canonicalSnapshotJson(node.path))).size !== root.nodes.length) throw new Error("Take 节点路径重复");
    }
    if (nodes > 1000000) throw new Error("Take 场景节点过多");
    frames.push(frame);
  }
  return { segment: value as TakeSegment, frames };
}
