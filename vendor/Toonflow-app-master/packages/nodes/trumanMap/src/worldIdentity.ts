import { canonicalSnapshotJson } from "./worldSnapshotCodec";
import { Mesh, SkinnedMesh } from "three";
import type { Object3D, BufferGeometry } from "three";
import type { SceneDocument } from "./sceneDocument";

const geometryCache = new WeakMap<BufferGeometry, { versions: string; arrays: ArrayBufferView[]; hash: string }>();
function hashBytes(arrays: ArrayBufferView[]) {
  let a = 2166136261, b = 0x9e3779b9;
  for (const array of arrays) for (const byte of new Uint8Array(array.buffer, array.byteOffset, array.byteLength)) {
    a = Math.imul(a ^ byte, 16777619); b = Math.imul(b ^ byte, 2246822519);
  }
  return `${a >>> 0}:${b >>> 0}`;
}
function geometryKey(geometry: BufferGeometry) {
  const attributes = [geometry.index, ...Object.keys(geometry.attributes).sort().map(key => geometry.attributes[key]), ...Object.keys(geometry.morphAttributes).sort().flatMap(key => geometry.morphAttributes[key as keyof typeof geometry.morphAttributes] ?? [])].filter(item => !!item);
  const versions = attributes.map(item => `${item.itemSize}:${item.normalized}:${"data" in item ? item.data.version : item.version}:${item.count}`).join("/");
  const arrays = attributes.map(item => "data" in item ? item.data.array : item.array);
  const previous = geometryCache.get(geometry);
  if (previous?.versions === versions && previous.arrays.length === arrays.length && arrays.every((array, index) => array === previous.arrays[index])) return previous.hash;
  const hash = JSON.stringify([Object.keys(geometry.attributes).sort(), Object.keys(geometry.morphAttributes).sort(), geometry.morphTargetsRelative, arrays.map(array => array.constructor.name), versions, hashBytes(arrays)]);
  geometryCache.set(geometry, { versions, arrays, hash });
  return hash;
}
export function stableModelBinding(root: Object3D) {
  const nodes: unknown[] = [];
  const visit = (node: Object3D, path: number[]) => {
    nodes.push([path, node.type, node.name, node.userData.worldSnapshotContentHash,
      node instanceof Mesh ? geometryKey(node.geometry) : undefined,
      node instanceof SkinnedMesh ? [node.skeleton.bones.map(bone => bone.name), node.skeleton.boneInverses.map(matrix => matrix.toArray())] : undefined]);
    node.children.forEach((child, index) => visit(child, [...path, index]));
  };
  visit(root, []);
  return nodes;
}

/** Stable object IDs belong to the scene document; Three UUIDs remain private cache identities. */
export function stableWorldBindings(document: SceneDocument, models: ReadonlyMap<string, Object3D>) {
  const ids = new Set<string>();
  return canonicalSnapshotJson(document.objects.map(object => {
    if (!object.id || ids.has(object.id)) throw new Error("世界快照要求场景对象 ID 唯一且非空");
    ids.add(object.id);
    const root = models.get(object.id);
    if (!root) throw new Error(`世界快照对象尚未加载：${object.id}`);
    const nodes = stableModelBinding(root);
    return [object, nodes];
  }));
}

