import {Database} from 'bun:sqlite';
import {gunzipSync} from 'node:zlib';
import {writeFileSync,statSync} from 'node:fs';
const root='D:/AI Stage/experiments/unifiedTake/';
const db=new Database('D:/AI Stage/experiments/sessionHistory/data/history.sqlite',{readonly:true});
const integrity=db.query('PRAGMA integrity_check').all();
const takeId='776183fc-637c-44c1-a4e7-8f74727e1d87';
const chunks=db.query('SELECT idx,content FROM take_chunks WHERE take_id=? ORDER BY idx').all(takeId) as any[];
const keys=chunks.map(row=>JSON.parse(gunzipSync(row.content).toString()).frames[0].key);
let maxQuaternionChange=0,bones=0;
for(const rootPose of keys[0].roots)for(const node of rootPose.nodes){if(node.type!=='Bone')continue;bones++;for(const frame of keys.slice(1)){const counterpart=frame.roots.find((r:any)=>r.id===rootPose.id)?.nodes.find((n:any)=>JSON.stringify(n.path)===JSON.stringify(node.path));if(counterpart)node.quaternion.forEach((v:number,i:number)=>maxQuaternionChange=Math.max(maxQuaternionChange,Math.abs(v-counterpart.quaternion[i])));}}
writeFileSync(root+'boneMotionEvidence.json',JSON.stringify({takeId,bones,keyFramesCompared:keys.length,maxQuaternionChange},null,2));
const jobs=db.query('SELECT id,take_id,status,error,directory,output,completed_at FROM film_jobs ORDER BY created_at').all();
const sizes=db.query('SELECT t.id,t.status,t.next_frame,t.next_segment,length(t.header) AS headerCharacters,sum(length(c.content)) AS chunkBytes FROM takes t LEFT JOIN take_chunks c ON c.take_id=t.id GROUP BY t.id').all();
writeFileSync(root+'storageAndJobsEvidence.json',JSON.stringify({integrity,databaseBytes:statSync('D:/AI Stage/experiments/sessionHistory/data/history.sqlite').size,jobs,takes:sizes},null,2));
console.log(JSON.stringify({integrity,bones,maxQuaternionChange,jobs:jobs.length}));db.close();
