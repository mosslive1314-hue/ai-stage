import { z } from "@toonflow/nodes-scaffold/runtime";
import { parseSceneDocument, sceneTimeSchema } from "./sceneValidation";
import { skeletalMotionSchema } from "./skeletalMotion";
import { encodeSnapshotGraph, decodeSnapshotGraph, canonicalSnapshotJson } from "./worldSnapshotCodec";
import type { SnapshotGraph } from "./worldSnapshotCodec";
import type { SceneDocument, SceneTime } from "./sceneDocument";
import type { PersistentWorldLifeSnapshot } from "./worldLife";

export { canonicalSnapshotJson } from "./worldSnapshotCodec";
export const worldSnapshotEngine = "toonflow-trumanMap/0.16.47-snapshot1";
const number = z.number().finite();
const vector = z.tuple([number, number, number]);
const quaternion = z.tuple([number, number, number, number]).refine(value => Math.abs(Math.hypot(...value) - 1) < 0.001, "快照旋转四元数无效");
const id = z.string().min(1).max(512);
const transform = z.strictObject({ id, position: vector, quaternion, scale: vector, fallSpeed: number.min(0), resting: z.boolean() });
const visual = z.looseObject({
  lastTime: number.optional(), distance: number,
  pose: z.looseObject({ action: z.enum(["graze", "alert", "idle", "walk", "interact", "work", "rest"]).optional(), seconds: number.optional(), speed: number.optional(), rate: number.positive().optional(),
    motion: z.strictObject({ motion: skeletalMotionSchema, time: number, duration: number.nonnegative() }).optional(),
    animation: z.strictObject({ name: id, time: number.nonnegative() }).optional(),
    clips: z.array(z.strictObject({ index: number.int().nonnegative(), time: number.nonnegative(), weight: number, timeScale: number, enabled: z.boolean() })).max(4096).optional(),
  }).optional(),
});
const actor = z.looseObject({ id, index: number.int().nonnegative(), groupId: id, previous: vector, current: vector, velocity: vector,
  initialPoint: vector.optional(), target: vector.optional(), threat: vector.optional(), radius: number.nonnegative(), height: number.nonnegative(),
  speed: number, heading: number, state: z.enum(["idle", "move", "alert", "flee"]), random: number.int(), until: number, senseAt: number, repathAt: number, patrol: number.int(),
  roadEdge: number.int(), roadDistance: number, roadSpeed: number, scheduledAt: number.optional(), started: z.boolean(), visual,
  members: z.array(z.strictObject({ objectId: id, visual })).max(4096).optional(),
  activity: z.looseObject({ step: number.int().nonnegative(), leg: number.int().nonnegative(), phase: z.enum(["travel", "dwell", "blocked", "done"]), until: number,
    retryAt: number, blocked: z.string(), slot: number, goal: vector.optional(), roadPath: z.array(number.int()), roadCursor: number.int(), roadGoalEdge: number.int(), roadGoalDistance: number,
    checked: z.boolean(), loopCount: number.int(), transferredAt: number,
  }).optional(),
});
const life = z.strictObject({ bindings: z.string().max(32000000), stoppedProgress: z.array(z.tuple([id, z.strictObject({ points: z.array(vector), point: number.int(), loopCount: number.int(), initialPoint: vector.optional(), resumeSource: vector.optional(), bodyOffset: vector.optional(), baseOffset: number.optional(), sourceScale: vector.optional(), assetSignature: z.string().max(32000000).optional(), current: vector.optional(), previous: vector.optional(), heading: number.optional(), speed: number.optional(), startAt: number.optional(), scheduledAt: number.optional(), started: z.boolean() })])).max(4096).optional(), state: z.strictObject({
  settingsSignature: z.string().max(16000000), targetTime: number, steppedTime: number, lastWorldClock: number.optional(),
  regions: z.array(z.strictObject({ key: z.string(), navMesh: z.unknown().optional(), simulation: z.record(z.string(), z.unknown()), proxies: z.array(z.tuple([z.string(), z.string()])) })).max(4096),
  actors: z.array(actor).max(4096),
  objectAnimation: z.looseObject({ starts: z.array(z.tuple([z.string(), number])), playing: z.boolean(), objects: z.array(z.looseObject({ id, transform: z.strictObject({ position: vector, quaternion, scale: vector }), applied: z.boolean(), terminal: z.string(), attached: z.boolean(), ready: z.boolean().optional(), visual: visual.optional() })).max(20000) }).optional(),
}) });
const runtimeSchema = z.strictObject({ life, records: z.array(transform).max(20000), gravityWake: z.boolean(), gravitySleeping: z.boolean(), animationTime: number.nonnegative(), worldTime: sceneTimeSchema });
export type WorldSnapshotRuntime = {
  life: PersistentWorldLifeSnapshot;
  records: { id: string; position: [number, number, number]; quaternion: [number, number, number, number]; scale: [number, number, number]; fallSpeed: number; resting: boolean }[];
  gravityWake: boolean; gravitySleeping: boolean; animationTime: number; worldTime: SceneTime;
};
export type WorldSnapshot = { format: "ai-stage/world-snapshot"; version: 1; engine: typeof worldSnapshotEngine; digest: string; payload: { scene: SceneDocument; runtime: SnapshotGraph } };

export async function snapshotBufferDigest(content: ArrayBuffer) {
  const digest = await crypto.subtle.digest("SHA-256", content);
  return [...new Uint8Array(digest)].map(value => value.toString(16).padStart(2, "0")).join("");
}
export async function snapshotDigest(value: unknown) {
  const content = new TextEncoder().encode(canonicalSnapshotJson(value));
  const digest = await crypto.subtle.digest("SHA-256", content);
  return [...new Uint8Array(digest)].map(value => value.toString(16).padStart(2, "0")).join("");
}
function validateRuntime(runtime: unknown) {
  // Validate without replacing graph nodes: navigation state intentionally shares references.
  runtimeSchema.parse(runtime);
  const result = runtime as WorldSnapshotRuntime;
  if (new Set(result.records.map(record => record.id)).size !== result.records.length || new Set(result.life.state.actors.map(actor => actor.id)).size !== result.life.state.actors.length
    || new Set(result.life.state.regions.map(region => region.key)).size !== result.life.state.regions.length) throw new Error("世界快照含重复 ID");
  return result;
}
export async function createWorldSnapshot(scene: SceneDocument, runtime: WorldSnapshotRuntime): Promise<WorldSnapshot> {
  validateRuntime(runtime);
  const payload = { scene: parseSceneDocument(scene), runtime: encodeSnapshotGraph(runtime) };
  return { format: "ai-stage/world-snapshot", version: 1, engine: worldSnapshotEngine, digest: await snapshotDigest(payload), payload };
}
export async function readWorldSnapshot(input: unknown) {
  const text = typeof input === "string" ? input : JSON.stringify(input);
  if (text.length > 90000000) throw new Error("世界快照文件过大");
  const envelope = z.strictObject({ format: z.literal("ai-stage/world-snapshot"), version: z.literal(1), engine: z.literal(worldSnapshotEngine), digest: z.string().regex(/^[a-f0-9]{64}$/),
    payload: z.strictObject({ scene: z.unknown(), runtime: z.unknown() }),
  }).parse(JSON.parse(text));
  if (await snapshotDigest(envelope.payload) !== envelope.digest) throw new Error("世界快照校验和不匹配");
  const scene = parseSceneDocument(envelope.payload.scene);
  if (new Set(scene.objects.map(object => object.id)).size !== scene.objects.length) throw new Error("世界快照场景对象 ID 重复");
  const runtime = validateRuntime(decodeSnapshotGraph(envelope.payload.runtime as SnapshotGraph));
  const ids = new Set(scene.objects.map(object => object.id));
  if (runtime.records.length !== ids.size || runtime.records.some(record => !ids.has(record.id))) throw new Error("世界快照物体引用不完整");
  return { envelope: envelope as WorldSnapshot, scene, runtime };
}

