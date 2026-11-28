/** JSON graph codec for navigation state: preserves shared references and typed buffers. */
import { DEFAULT_QUERY_FILTER } from "navcat";
type Value = null | boolean | number | string | { ref: number } | { special: string };
type Node = { kind: string; entries?: [string, Value][]; items?: Value[]; pairs?: [Value, Value][]; type?: string; bytes?: string; buffer?: Value; byteOffset?: number; byteLength?: number };
export type SnapshotGraph = { root: Value; nodes: Node[] };
const typedArrays = { Int8Array, Uint8Array, Uint8ClampedArray, Int16Array, Uint16Array, Int32Array, Uint32Array, Float32Array, Float64Array };
function base64(bytes: Uint8Array) { let text = ""; for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192)); return btoa(text); }
export function encodeSnapshotGraph(value: unknown): SnapshotGraph {
  const nodes: Node[] = [], seen = new Map<object, number>();
  function visit(value: unknown): Value {
    if (value === DEFAULT_QUERY_FILTER.getCost) return { special: "navcat.default.getCost" };
    if (value === DEFAULT_QUERY_FILTER.passFilter) return { special: "navcat.default.passFilter" };
    if (value === undefined) return { special: "undefined" };
    if (Object.is(value, -0)) return { special: "negativeZero" };
    if (typeof value === "number" && !Number.isFinite(value)) return { special: String(value) };
    if (value === null || typeof value === "string" || typeof value === "number" || typeof value === "boolean") return value;
    if (typeof value !== "object") throw new Error("世界快照含不可序列化的值");
    const previous = seen.get(value); if (previous !== undefined) return { ref: previous };
    if (nodes.length >= 250000) throw new Error("世界快照节点过多");
    const ref = nodes.length, node: Node = { kind: "" }; seen.set(value, ref); nodes.push(node);
    if (value instanceof ArrayBuffer) {
      node.kind = "buffer"; node.type = "ArrayBuffer"; node.bytes = base64(new Uint8Array(value));
    } else if (ArrayBuffer.isView(value)) {
      node.kind = "view"; node.type = value.constructor.name;
      if (!Object.hasOwn(typedArrays, node.type)) throw new Error("不支持的世界快照缓冲区");
      node.buffer = visit(value.buffer); node.byteOffset = value.byteOffset; node.byteLength = value.byteLength;
    } else if (Array.isArray(value)) { node.kind = "array"; node.items = value.map(visit); }
    else if (value instanceof Map) { node.kind = "map"; node.pairs = [...value].map(([key, child]) => [visit(key), visit(child)]); }
    else if (value instanceof Set) { node.kind = "set"; node.items = [...value].map(visit); }
    else {
      if (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) throw new Error(`不支持的世界快照对象：${value.constructor.name}`);
      node.kind = "object"; node.entries = Object.keys(value).sort().map(key => [key, visit((value as Record<string, unknown>)[key])]);
    }
    return { ref };
  }
  return { root: visit(value), nodes };
}
export function decodeSnapshotGraph(graph: SnapshotGraph): unknown {
  if (!graph || !Array.isArray(graph.nodes) || graph.nodes.length > 250000) throw new Error("世界快照图无效");
  let bufferBytes = 0;
  const objects = graph.nodes.map(node => {
    if (!node || typeof node !== "object") throw new Error("世界快照节点无效");
    switch (node.kind) {
      case "object": return Object.create(null) as Record<string, unknown>;
      case "array": return [] as unknown[];
      case "map": return new Map();
      case "set": return new Set();
      case "view": return undefined;
      case "buffer": {
        if (typeof node.bytes !== "string" || typeof node.type !== "string" || node.bytes.length > 90000000) throw new Error("世界快照缓冲区无效");
        const text = atob(node.bytes); bufferBytes += text.length;
        if (bufferBytes > 67108864) throw new Error("世界快照缓冲区过大");
        const data = Uint8Array.from(text, char => char.charCodeAt(0)).buffer;
        if (node.type === "ArrayBuffer") return data;
        if (!Object.hasOwn(typedArrays, node.type)) throw new Error("世界快照缓冲区类型无效");
        const Type = typedArrays[node.type as keyof typeof typedArrays];
        return new Type(data);
      }
      default: throw new Error("世界快照节点类型无效");
    }
  });
  graph.nodes.forEach((node, index) => {
    if (node.kind !== "view") return;
    if (!node.buffer || typeof node.buffer !== "object" || !("ref" in node.buffer) || !Number.isInteger(node.buffer.ref)
      || !node.type || !Object.hasOwn(typedArrays, node.type) || !Number.isInteger(node.byteOffset) || !Number.isInteger(node.byteLength)) throw new Error("世界快照缓冲区视图无效");
    const buffer = objects[node.buffer.ref];
    const Type = typedArrays[node.type as keyof typeof typedArrays];
    if (!(buffer instanceof ArrayBuffer) || node.byteOffset! < 0 || node.byteLength! < 0 || node.byteOffset! + node.byteLength! > buffer.byteLength
      || node.byteLength! % Type.BYTES_PER_ELEMENT || node.byteOffset! % Type.BYTES_PER_ELEMENT) throw new Error("世界快照缓冲区视图越界");
    objects[index] = new Type(buffer, node.byteOffset, node.byteLength! / Type.BYTES_PER_ELEMENT);
  });
  function read(value: Value): unknown {
    if (value === null || typeof value !== "object") { if (!["boolean", "number", "string"].includes(typeof value) && value !== null) throw new Error("世界快照值无效"); return value; }
    if ("ref" in value) { if (!Number.isInteger(value.ref) || value.ref < 0 || value.ref >= objects.length) throw new Error("世界快照引用无效"); return objects[value.ref]; }
    switch (value.special) { case "navcat.default.getCost": return DEFAULT_QUERY_FILTER.getCost; case "navcat.default.passFilter": return DEFAULT_QUERY_FILTER.passFilter; case "negativeZero": return -0; case "undefined": return undefined; case "NaN": return NaN; case "Infinity": return Infinity; case "-Infinity": return -Infinity; default: throw new Error("世界快照数值标记无效"); }
  }
  graph.nodes.forEach((node, index) => {
    const target = objects[index];
    if (node.kind === "object") {
      if (!Array.isArray(node.entries)) throw new Error("世界快照对象字段无效");
      const keys = new Set<string>();
      for (const pair of node.entries) {
        if (!Array.isArray(pair) || pair.length !== 2 || typeof pair[0] !== "string" || keys.has(pair[0])) throw new Error("世界快照字段重复或无效");
        keys.add(pair[0]); (target as Record<string, unknown>)[pair[0]] = read(pair[1]);
      }
    } else if (node.kind === "array" || node.kind === "set") {
      if (!Array.isArray(node.items)) throw new Error("世界快照数组无效");
      for (const item of node.items) node.kind === "array" ? (target as unknown[]).push(read(item)) : (target as Set<unknown>).add(read(item));
    } else if (node.kind === "map") {
      if (!Array.isArray(node.pairs)) throw new Error("世界快照映射无效");
      for (const pair of node.pairs) { if (!Array.isArray(pair) || pair.length !== 2) throw new Error("世界快照映射项无效"); (target as Map<unknown, unknown>).set(read(pair[0]), read(pair[1])); }
    }
  });
  return read(graph.root);
}
export function canonicalSnapshotJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(child => canonicalSnapshotJson(child) ?? "null").join(",")}]`;
  return `{${Object.keys(value).sort().filter(key => (value as Record<string, unknown>)[key] !== undefined).map(key => `${JSON.stringify(key)}:${canonicalSnapshotJson((value as Record<string, unknown>)[key])}`).join(",")}}`;
}

