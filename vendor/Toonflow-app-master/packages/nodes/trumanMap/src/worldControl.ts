import type { SceneDocument } from "./sceneDocument";
import type { ObjectTransform } from "./sceneViewport";
import { getPerformanceObjectIds } from "./performanceDocument";

export function changeWorldControl(document: SceneDocument, placements: (ObjectTransform & { id: string })[], actor: string, owner: "human" | "ai", suspendedTracks: string[]) {
  const scene = JSON.parse(JSON.stringify(document)) as SceneDocument;
  const tracks = scene.life?.tracks ?? [];
  if (tracks.some(track => track.objectId !== actor && getPerformanceObjectIds(track.objectId, scene.objectGroups).includes(actor))) throw new Error("该角色使用分组动线，请先拆分为独立动线再接管");
  if (owner === "human") {
    const placement = placements.find(value => value.id === actor), object = scene.objects.find(value => value.id === actor);
    if (placement && object) Object.assign(object, placement);
  }
  const suspended = owner === "human" ? tracks.filter(track => track.objectId === actor && track.enabled !== false).map(track => track.id) : suspendedTracks;
  for (const track of tracks) if (track.objectId === actor && suspended.includes(track.id)) track.enabled = owner !== "human";
  return { document: scene, suspendedTracks: suspended };
}
