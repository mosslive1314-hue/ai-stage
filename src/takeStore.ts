import { gzipSync, gunzipSync } from "node:zlib";
import { createHash, randomUUID } from "node:crypto";
import { canonicalSnapshotJson, readWorldSnapshot } from "../vendor/Toonflow-app-master/packages/nodes/trumanMap/src/worldSnapshot";
import { readTakeSegment, type TakeHeader } from "../vendor/Toonflow-app-master/packages/nodes/trumanMap/src/worldTake";
import { HistoryError, HistoryStore } from "./historyStore";
import { readVoiceAudio, type TakeVoiceCue } from "../vendor/Toonflow-app-master/packages/nodes/trumanMap/src/worldVoice";
type TakeRow = { id: string; session: string; branch: string; generation: number; checkpoint_id: string; header: string; header_checksum: string; status: string; next_frame: number; next_segment: number; last_time: number; last_event: number; last_digest: string | null; request_id: string; fingerprint: string; created_at: string };
const hash = (value: unknown) => createHash("sha256").update(canonicalSnapshotJson(value)).digest("hex");
export class TakeStore {
  constructor(private history: HistoryStore) {
    history.db.exec(`CREATE TABLE IF NOT EXISTS takes(id TEXT PRIMARY KEY,session TEXT NOT NULL,branch TEXT NOT NULL,generation INTEGER NOT NULL,checkpoint_id TEXT NOT NULL,header TEXT NOT NULL,header_checksum TEXT NOT NULL,status TEXT NOT NULL,next_frame INTEGER NOT NULL,next_segment INTEGER NOT NULL,last_time INTEGER NOT NULL,last_event INTEGER NOT NULL,last_digest TEXT,request_id TEXT NOT NULL,fingerprint TEXT NOT NULL,created_at TEXT NOT NULL,UNIQUE(session,request_id));
      CREATE TABLE IF NOT EXISTS take_chunks(take_id TEXT NOT NULL,idx INTEGER NOT NULL,first_frame INTEGER NOT NULL,frame_count INTEGER NOT NULL,first_time INTEGER NOT NULL,last_time INTEGER NOT NULL,digest TEXT NOT NULL,previous TEXT,content BLOB NOT NULL,PRIMARY KEY(take_id,idx));
      UPDATE takes SET status='interrupted' WHERE status='recording';`);
    history.db.exec("CREATE TABLE IF NOT EXISTS take_voice(take_id TEXT NOT NULL,id TEXT NOT NULL,actor TEXT NOT NULL,offset_us INTEGER NOT NULL,duration_us INTEGER NOT NULL,digest TEXT NOT NULL,samples INTEGER NOT NULL,pcm BLOB NOT NULL,PRIMARY KEY(take_id,id));");
  }
  private row(session: string, id: unknown) {
    if (typeof id !== "string") throw new HistoryError("Take ID 无效", 400);
    const row = this.history.db.query("SELECT * FROM takes WHERE session=? AND id=?").get(session, id) as TakeRow | null;
    if (!row) throw new HistoryError("找不到 Take", 404);
    if (hash(JSON.parse(row.header)) !== row.header_checksum) throw new HistoryError("Take 元数据校验和不匹配", 400);
    return row;
  }
  start(session: string, input: any) {
    if (!Number.isInteger(input.fps) || input.fps < 1 || input.fps > 60 || typeof input.binding !== "string" || input.binding.length > 32000000 || typeof input.requestId !== "string" || !input.requestId || input.requestId.length > 512) throw new HistoryError("Take 参数无效", 400);
    const fingerprint = hash(input);
    return this.history.db.transaction(() => {
      const previous = this.history.db.query("SELECT id,fingerprint,header_checksum FROM takes WHERE session=? AND request_id=?").get(session, input.requestId) as { id: string; fingerprint: string; header_checksum: string } | null;
      if (previous) { if (previous.fingerprint !== fingerprint) throw new HistoryError("Take 请求 ID 内容冲突"); return { id: previous.id, headDigest: previous.header_checksum }; }
      const authority = this.history.authority(session);
      if (authority.pending || canonicalSnapshotJson(authority.cursor) !== canonicalSnapshotJson(input.cursor)) throw new HistoryError("历史状态已变化，无法开始 Take");
      const checkpoint = this.history.readCheckpoint(session, authority.checkpointId);
      const id = randomUUID(), header: TakeHeader = { format: "ai-stage/take", version: 1, fps: input.fps, checkpointId: checkpoint.id, binding: input.binding, world: checkpoint.world as TakeHeader["world"] };
      this.history.db.query("INSERT INTO takes VALUES(?,?,?,?,?,?,?,'recording',0,0,-1,?,?,?,?,?)").run(id, session, authority.cursor.branch, authority.cursor.generation, checkpoint.id, JSON.stringify(header), hash(header), checkpoint.seq, hash(header), input.requestId, fingerprint, new Date().toISOString());
      return { id, headDigest: hash(header) };
    })();
  }
  list(session: string) { return this.history.db.query("SELECT id,branch,status,next_frame AS frameCount,next_segment AS segmentCount,last_time AS lastTimeUs,created_at AS createdAt FROM takes WHERE session=? ORDER BY rowid DESC LIMIT 200").all(session); }
  async info(session: string, id: unknown) {
    const { row, header, chunks } = this.history.db.transaction(() => {
      const row = this.row(session, id), header = JSON.parse(row.header) as TakeHeader;
      const chunks = this.history.db.query("SELECT idx AS chunkIndex,first_frame AS firstFrame,frame_count AS frameCount,first_time AS firstTimeUs,last_time AS lastTimeUs,digest,previous,length(content) AS bytes FROM take_chunks WHERE take_id=? ORDER BY idx").all(row.id);
      return { row, header, chunks };
    })();
    await readWorldSnapshot(header.world);
    const voice = this.history.db.query("SELECT id,actor,offset_us AS offsetUs,duration_us AS durationUs,digest,samples FROM take_voice WHERE take_id=? ORDER BY offset_us,id").all(row.id).map(cue => ({ ...(cue as object), role: "director-input" as const }));
    return { id: row.id, branch: row.branch, generation: row.generation, status: row.status, nextFrame: row.next_frame, nextSegment: row.next_segment, lastTimeUs: row.last_time, header, headerDigest: row.header_checksum, headDigest: row.last_digest, chunks, voice };
  }
  attachVoice(session: string, input: any) {
    const { pcm, samples } = readVoiceAudio(input.audio), digest = createHash("sha256").update(pcm).digest("hex");
    if (typeof input.clipId !== "string" || !/^[a-zA-Z0-9_-]{1,128}$/.test(input.clipId) || typeof input.actor !== "string" || !Number.isSafeInteger(input.offsetUs) || input.offsetUs < 0 || input.offsetUs > 86400000000) throw new HistoryError("语音时间轴参数无效", 400);
    return this.history.db.transaction(() => {
      const row = this.row(session, input.takeId), authority = this.history.authority(session), state = this.history.status(session), control = state.controls[input.actor];
      if (row.status !== "recording" || authority.pending || authority.cursor.branch !== row.branch || authority.cursor.generation !== row.generation || !control || control.owner !== "ai" || control.epoch !== input.epoch || canonicalSnapshotJson(authority.cursor) !== canonicalSnapshotJson(input.cursor)) throw new HistoryError("语音录入期间 Take、现场或角色控制权已变化");
      const old = this.history.db.query("SELECT actor,offset_us,digest FROM take_voice WHERE take_id=? AND id=?").get(row.id, input.clipId) as { actor: string; offset_us: number; digest: string } | null;
      if (old && (old.actor !== input.actor || old.offset_us !== input.offsetUs || old.digest !== digest)) throw new HistoryError("语音片段 ID 内容不同");
      if (!old) {
        const size = this.history.db.query("SELECT count(*) AS count FROM take_voice WHERE take_id=?").get(row.id) as { count: number };
        if (size.count >= 120) throw new HistoryError("当前 Take 最多记录 120 段语音", 400);
        this.history.db.query("INSERT INTO take_voice VALUES(?,?,?,?,?,?,?,?)").run(row.id, input.clipId, input.actor, input.offsetUs, Math.round(samples * 1000000 / 16000), digest, samples, pcm);
      }
      return { id: input.clipId, actor: input.actor, role: "director-input", offsetUs: input.offsetUs, durationUs: Math.round(samples * 1000000 / 16000), digest, samples } satisfies TakeVoiceCue;
    })();
  }
  voice(session: string, input: any) {
    const row = this.row(session, input.takeId);
    const clip = this.history.db.query("SELECT pcm,digest FROM take_voice WHERE take_id=? AND id=?").get(row.id, input.clipId) as { pcm: Uint8Array; digest: string } | null;
    if (!clip) throw new HistoryError("找不到语音片段", 404);
    if (createHash("sha256").update(clip.pcm).digest("hex") !== clip.digest) throw new HistoryError("语音片段校验和错误", 400);
    return { format: "pcm-f32le", sampleRate: 16000, data: Buffer.from(clip.pcm).toString("base64") };
  }
  async append(session: string, input: any) {
    const { segment, frames } = await readTakeSegment(input.segment);
    const content = gzipSync(JSON.stringify(segment), { level: 6 });
    if (content.length > 32000000) throw new HistoryError("Take 分段过大", 400);
    return this.history.db.transaction(() => {
      const row = this.row(session, input.takeId);
      const old = this.history.db.query("SELECT digest FROM take_chunks WHERE take_id=? AND idx=?").get(row.id, segment.index) as { digest: string } | null;
      if (old) { if (old.digest !== segment.digest) throw new HistoryError("Take 分段编号已提交其他内容"); return { nextFrame: row.next_frame, nextSegment: row.next_segment, digest: row.last_digest }; }
      const authority = this.history.authority(session);
      if (row.status !== "recording" || authority.pending || authority.cursor.branch !== row.branch || authority.cursor.generation !== row.generation) throw new HistoryError("录制分支或任务代次已变化，请结束当前 Take");
      const first = frames[0]!, last = frames.at(-1)!;
      if (segment.index !== row.next_segment || segment.firstFrame !== row.next_frame || segment.previous !== row.last_digest || first.timeUs <= row.last_time || first.eventSeq < row.last_event || last.eventSeq > authority.headSeq) throw new HistoryError("Take 分段索引、事件序号或哈希链不连续");
      this.history.db.query("INSERT INTO take_chunks VALUES(?,?,?,?,?,?,?,?,?)").run(row.id, segment.index, first.index, frames.length, first.timeUs, last.timeUs, segment.digest, segment.previous, content);
      this.history.db.query("UPDATE takes SET next_frame=?,next_segment=next_segment+1,last_time=?,last_event=?,last_digest=? WHERE id=?").run(last.index + 1, last.timeUs, last.eventSeq, segment.digest, row.id);
      return { nextFrame: last.index + 1, nextSegment: row.next_segment + 1, digest: segment.digest };
    })();
  }
  stop(session: string, input: any) {
    return this.history.db.transaction(() => {
      const row = this.row(session, input.takeId), authority = this.history.authority(session);
      if (input.expectedFrames !== row.next_frame) throw new HistoryError("仍有 Take 帧未提交，不能标记完成");
      if (row.status === "recording") {
        const status = input.interrupted || authority.pending || authority.cursor.branch !== row.branch || authority.cursor.generation !== row.generation ? "interrupted" : "complete";
        this.history.db.query("UPDATE takes SET status=? WHERE id=?").run(status, row.id);
      }
      return { id: row.id, status: this.row(session, row.id).status, frames: row.next_frame };
    })();
  }
  async chunk(session: string, id: unknown, index: unknown) {
    const row = this.row(session, id);
    if (!Number.isSafeInteger(index) || Number(index) < 0) throw new HistoryError("Take 分段编号无效", 400);
    const chunk = this.history.db.query("SELECT content,digest FROM take_chunks WHERE take_id=? AND idx=?").get(row.id, Number(index)) as { content: Uint8Array; digest: string } | null;
    if (!chunk) throw new HistoryError("找不到 Take 分段", 404);
    const value = JSON.parse(gunzipSync(chunk.content, { maxOutputLength: 64000000 }).toString());
    if (value.digest !== chunk.digest) throw new HistoryError("Take 分段存储校验失败", 400);
    return (await readTakeSegment(value)).segment;
  }
}
