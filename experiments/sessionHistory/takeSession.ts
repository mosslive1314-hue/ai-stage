import {createSceneViewport} from '@stage/sceneViewport';
import {readWorldSnapshot,snapshotDigest} from '@stage/worldSnapshot';
import {createWorldHistoryClient} from '@stage/worldHistoryClient';
import {createWorldTakeRecorder,createWorldTakeReader} from '@stage/worldTakeSession';
import {createTakeSegment} from '@stage/worldTake';
import {changeWorldControl} from '@stage/worldControl';
const ensure=(condition:unknown,message:string)=>{if(!condition)throw Error(message);};
let client:any,viewport:any,reader:any,expected:any[],binding:string,summary:any,takeId:string;
function rootPositions(){return viewport.getObjectPlacements(true);}
function maxPoseError(frame:any){let max=0,count=0;for(const root of frame.roots){ensure(root.id.startsWith('object:'),'fixture contains unexpected root');const record=viewport.runtimeProbe.records.get(root.id.slice(7));ensure(record,'missing root');for(const pose of root.nodes){let object=record.group;for(const i of pose.path)object=object.children[i];for(const [name,actual]of [['position',object.position.toArray()],['quaternion',object.quaternion.toArray()],['scale',object.scale.toArray()]] as any){for(let j=0;j<actual.length;j++)max=Math.max(max,Math.abs(actual[j]-pose[name][j]));}ensure(object.visible===pose.visible,'visibility mismatch');count++;}}return {max,count};}
async function reject(fn:()=>Promise<unknown>){try{await fn();return false;}catch{return true;}}
export async function runTake(){
  const connection=await fetch('/@fs/D:/AI%20Stage/experiments/sessionHistory/data/connection.json').then(r=>r.json());const sessionId='take-'+crypto.randomUUID();client=createWorldHistoryClient(async()=>JSON.stringify({...connection,sessionId}));
  const file=await fetch('/delivery/worldSnapshot.json').then(r=>r.json());const parsed=await readWorldSnapshot(file);let active=false;
  viewport=createSceneViewport(document.querySelector('#view')!,{document:parsed.scene,loadModel:async()=>{throw Error('no models')},canSimulateObjects:()=>active,onSelect:()=>{},onTransform:()=>{},onViewChange:()=>{},onError:console.error});await viewport.whenReady();viewport.runtimeProbe.freeze();active=true;await viewport.loadWorldSnapshot(file);
  expected=[];
  const recorder=createWorldTakeRecorder(client,{world:()=>viewport.saveWorldSnapshot(),binding:()=>viewport.getRecordedTakeBinding(),frame:(index:number,timeUs:number,eventSeq:number,key:string)=>{const frame=viewport.captureRecordedTakeFrame(index,timeUs,eventSeq,key);expected.push(structuredClone(frame));return frame;}},10,20);
  takeId=await recorder.start();binding=viewport.getRecordedTakeBinding();let state=await client.status();const actor=Object.keys(state.controls)[0];let suspended:string[]=[];let takeoverError=0,returnError=0;
  for(let index=0;index<60;index++){
    if(index){viewport.runtimeProbe.tick(.05);viewport.runtimeProbe.tick(.05);}
    if(index===20||index===40){
      state=await client.status();const owner=index===20?'human':'ai';const before=rootPositions().find((v:any)=>v.id===actor).position;
      const change=changeWorldControl(viewport.runtimeProbe.physics().document,rootPositions(),actor,owner,suspended);suspended=change.suspendedTracks;viewport.sync(change.document);await viewport.whenReady();const after=rootPositions().find((v:any)=>v.id===actor).position;
      const error=Math.hypot(before.x-after.x,before.y-after.y,before.z-after.z);if(index===20)takeoverError=error;else returnError=error;
      await client.save(state.cursor,await viewport.saveWorldSnapshot(),{type:'transfer',actor,owner,suspendedTracks:suspended});
    }
    if(index===30){state=await client.status();const token=(await client.lease(state.cursor,actor,'human')).token;const doc=viewport.runtimeProbe.physics().document;doc.objects.find((v:any)=>v.id===actor).position.x+=.4;viewport.sync(doc);await viewport.whenReady();await client.command(token,await viewport.saveWorldSnapshot(),{name:'human-move'});}
    await recorder.sample(index*100000);
  }
  const stopped=await recorder.stop();ensure(stopped.committedFrames===60,'missing committed frames');
  reader=await createWorldTakeReader(client,takeId);ensure(reader.info.chunks.length===3,'wrong segment count');
  let maxError=0;for(const i of [0,37,19,59,20,40,3]){const frame=await reader.at(i*100000);ensure(await snapshotDigest(frame)===await snapshotDigest(expected[i]),'decoded frame differs');await viewport.loadRecordedTakeWorld(reader.info.header.world);viewport.applyRecordedTakeFrame(frame,binding);maxError=Math.max(maxError,maxPoseError(frame).max);}
  const frame=await reader.at(3700000);viewport.applyRecordedTakeFrame(frame,binding);await viewport.captureCanvas(undefined,320);const afterCapture=maxPoseError(frame);ensure(afterCapture.max<1e-7,'capture overwrote fact poses');
  const duplicate=(await client.takeChunk(takeId,0));const duplicateReceipt=await client.takeAppend(takeId,duplicate);ensure(duplicateReceipt.nextFrame===60,'duplicate chunk appended');
  const conflicting=structuredClone(duplicate);conflicting.frames[0].key.animationTime+=1;const{digest,...payload}=conflicting;conflicting.digest=await snapshotDigest(payload);const conflictingChunkRejected=await reject(()=>client.takeAppend(takeId,conflicting));
  ensure(takeoverError<1e-7&&returnError<1e-7,'control handoff teleported');ensure(maxError<1e-7,'pose replay mismatch');
  const boneCount=expected[0].roots.flatMap((r:any)=>r.nodes).filter((n:any)=>n.type==='Bone').length;
  const bytes=reader.info.chunks.reduce((s:number,c:any)=>s+c.bytes,0),rawBytes=JSON.stringify(expected).length;
  summary={sessionId,takeId,objects:parsed.scene.objects.length,frames:60,segments:3,boneCount,maxPoseComponentError:maxError,afterCapturePoseError:afterCapture.max,takeoverPositionError:takeoverError,returnPositionError:returnError,duplicateChunkExactlyOnce:true,conflictingChunkRejected,cacheSegments:reader.cachedSegments(),compressedChunkBytes:bytes,rawFrameJsonCharacters:rawBytes,poseNodes:afterCapture.count};
  (window as any).takeVerification={finishAfterRestart,viewport:()=>viewport,reader:()=>reader};return summary;
}
async function finishAfterRestart(){reader=await createWorldTakeReader(client,takeId);let maxError=0;for(const i of [59,0,40,19]){const frame=await reader.at(i*100000);await viewport.loadRecordedTakeWorld(reader.info.header.world);viewport.applyRecordedTakeFrame(frame,binding);maxError=Math.max(maxError,maxPoseError(frame).max);}ensure(maxError<1e-7,'restart replay mismatch');return {...summary,restartReplayPoseError:maxError,recordingStatus:reader.info.status};}
