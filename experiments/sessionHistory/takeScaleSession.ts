import {createSceneViewport} from '@stage/sceneViewport';
import {readWorldSnapshot,snapshotDigest} from '@stage/worldSnapshot';
import {createWorldHistoryClient} from '@stage/worldHistoryClient';
import {createWorldTakeRecorder,createWorldTakeReader} from '@stage/worldTakeSession';
export async function startScale(options:{crashTrial?:boolean}={}){
 const connection=await fetch('/@fs/D:/AI%20Stage/experiments/sessionHistory/data/connection.json').then(r=>r.json());
 const sessionId='scale-'+crypto.randomUUID(),client=createWorldHistoryClient(async()=>JSON.stringify({...connection,sessionId}));
 const file=await fetch('/delivery/worldSnapshot.json').then(r=>r.json()),parsed=await readWorldSnapshot(file);
 let active=false;
 const viewport=createSceneViewport(document.querySelector('#view')!,{document:parsed.scene,loadModel:async()=>{throw Error('no external models')},canSimulateObjects:()=>active,onSelect:()=>{},onTransform:()=>{},onViewChange:()=>{},onError:console.error});
 await viewport.whenReady();viewport.runtimeProbe.freeze();active=true;await viewport.loadWorldSnapshot(file);
 const source={world:()=>viewport.saveWorldSnapshot(),binding:()=>viewport.getRecordedTakeBinding(),frame:(...args:any[])=>viewport.captureRecordedTakeFrame(...args)};
 const recorder=createWorldTakeRecorder(client,source,10,20);const takeId=await recorder.start();
 const result:any={sessionId,takeId,objects:parsed.scene.objects.length,startedAt:new Date().toISOString(),maxBuffered:0,maxGapMs:0};
 const hashes=new Map<number,string>();let last=performance.now(),start=last,count=0;
 const run=(async()=>{
  while(performance.now()-start<60000){
   const now=performance.now(),gap=now-last;result.maxGapMs=Math.max(result.maxGapMs,gap);last=now;
   // Advance through actual elapsed time in bounded simulation steps.
   let remaining=gap/1000;while(remaining>0){const dt=Math.min(.05,remaining);viewport.runtimeProbe.tick(dt);remaining-=dt;}
   await recorder.sample(Math.round((now-start)*1000));
   if(count%100===0)hashes.set(count,await snapshotDigest(viewport.captureRecordedTakeFrame(count,Math.round((now-start)*1000),(await client.authority()).headSeq,source.binding())));
   count++;result.maxBuffered=Math.max(result.maxBuffered,recorder.state().bufferedFrames);
   await new Promise(r=>setTimeout(r,Math.max(0,100-(performance.now()-now))));
  }
  result.elapsedMs=performance.now()-start;result.stopped=await recorder.stop();
  const reader=await createWorldTakeReader(client,takeId);result.chunkBytes=reader.info.chunks.reduce((s:any,c:any)=>s+c.bytes,0);result.segments=reader.info.chunks.length;
  result.hashChecks=0;for(const [index,hash]of hashes){const segment=await reader.segment(Math.floor(index/20)),frame=segment[index%20];if(await snapshotDigest(frame)!==hash)throw Error('scale frame changed');result.hashChecks++;}
  result.cachedSegments=reader.cachedSegments();
  if(options.crashTrial===false)return result;
  const crash=createWorldTakeRecorder(client,source,10,20);result.crashTakeId=await crash.start();
  for(let i=0;i<35;i++){viewport.runtimeProbe.tick(.1);await crash.sample(i*100000);}
  result.beforeCrash=crash.state();
  (window as any).scaleTest.finishCrash=async()=>{let fenced=false;try{await crash.sample(3500000);}catch{fenced=true;}const stopped=await crash.stop(true);const recovered=await createWorldTakeReader(client,result.crashTakeId);const last=await recovered.at(999999999);if(!fenced||stopped.committedFrames!==20||stopped.uncommittedFrames!==15||last.index!==19)throw Error('crash recovery mismatch');return {...result,crash:{fenced,stopped,recoveredFrames:recovered.info.nextFrame,lastIndex:last.index,status:recovered.info.status}};};
  result.readyForCrash=true;return result;
 })();
 (window as any).scaleTest={result,run,viewport};run.catch(e=>{result.error=String(e)});return {sessionId,takeId};
}
