import {createSceneViewport} from '@stage/sceneViewport';
import {createWorldHistoryClient} from '@stage/worldHistoryClient';
import {createWorldTakeReader} from '@stage/worldTakeSession';
import {exportRecordedTake} from '@stage/worldTakeExport';
import {createSceneCamera} from '@stage/cameraDocument';
export async function renderFilm(directory:string){
  const connection=await fetch('/@fs/D:/AI%20Stage/experiments/sessionHistory/data/connection.json').then(r=>r.json());
  const evidence=await fetch('/@fs/D:/AI%20Stage/experiments/unifiedTake/restartEvidence.json').then(r=>r.json());
  const client=createWorldHistoryClient(async()=>JSON.stringify({...connection,sessionId:evidence.sessionId}));
  const reader=await createWorldTakeReader(client,evidence.takeId);
  const viewport=createSceneViewport(document.querySelector('#view')!,{document:reader.info.header.world.payload.scene,canSimulateObjects:()=>false,loadModel:async()=>{throw Error('no external models')},onSelect:()=>{},onTransform:()=>{},onViewChange:()=>{},onError:console.error});
  await viewport.whenReady();viewport.runtimeProbe.freeze();await viewport.loadRecordedTakeWorld(reader.info.header.world);
  const cameras=[createSceneCamera('wide','全景',{position:{x:14,y:18,z:-16},target:{x:0,y:1,z:-3},focalLength:24}),createSceneCamera('close','骨骼近景',{position:{x:3,y:2.5,z:-10},target:{x:0,y:1,z:-7},focalLength:50})];
  const output={directory,absoluteDirectory:directory,write:async(path:string,file:Blob)=>{await (window as any).writeTakeExport(path,Array.from(new Uint8Array(await file.arrayBuffer())));}};
  const manifest=await exportRecordedTake(reader,{apply:(frame,key)=>viewport.applyRecordedTakeFrame(frame,key),capture:(framing,width)=>viewport.captureCanvas(framing,width),resolve:(camera,time)=>viewport.getRecordedTakeCamera(camera,time)},output,{width:640,cameras,cameraClock:'take',progress:value=>{(window as any).filmProgress=value;}});
  const job=await client.filmStart(evidence.takeId,directory);
  (window as any).filmCheck={status:()=>client.filmStatus(job.id),cancel:()=>client.filmCancel(job.id)};
  return {manifest,jobId:job.id,directory};
}
