import { Database } from "bun:sqlite";
import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { canonicalSnapshotJson } from "../vendor/Toonflow-app-master/packages/nodes/trumanMap/src/worldSnapshotCodec";
import { readWorldSnapshot } from "../vendor/Toonflow-app-master/packages/nodes/trumanMap/src/worldSnapshot";

type World = { format: string; version: number; engine: string; digest: string; payload: { scene: { objects: { id: string; name: string; asset: { shape?: string } }[]; life?: { tracks?: { objectId: string }[] } }; runtime: unknown } };
type Controls = Record<string, { owner: "human" | "ai"; epoch: number; suspendedTracks?: string[] }>;
type Cursor = { generation: number; branch: string; revision: number };
type Session = { id: string; generation: number; active_branch: string; pending: string | null };
type Branch = { id: string; session: string; name: string; parent: string | null; fork_seq: number; head_seq: number; revision: number; head_checkpoint: string };
type Checkpoint = { id: string; session: string; branch: string; seq: number; world: string; controls: string; checksum: string; created_at: string };
export class HistoryError extends Error { constructor(message: string, public status = 409) { super(message); } }
const hash = (value: unknown) => createHash("sha256").update(canonicalSnapshotJson(value)).digest("hex");
function key(value: unknown, name = "标识"): string { if (typeof value !== "string" || !value.length || value.length > 512) throw new HistoryError(`${name}无效`, 400); return value; }
function world(value: any): World {
  if (value?.format !== "ai-stage/world-snapshot" || value.version !== 1 || value.engine !== "toonflow-trumanMap/0.16.47-snapshot1" || !value.payload?.runtime || !Array.isArray(value.payload?.scene?.objects) || value.digest !== hash(value.payload)) throw new HistoryError("世界快照格式、版本或校验和无效", 400);
  const ids = value.payload.scene.objects.map((object: any) => key(object.id));
  if (ids.length > 20000 || new Set(ids).size !== ids.length) throw new HistoryError("场景对象 ID 重复或数量过多", 400);
  return value;
}
function controlsFor(snapshot: World, previous: Controls = {}): Controls {
  const tracked = new Set(snapshot.payload.scene.life?.tracks?.map(track => track.objectId));
  return Object.fromEntries(snapshot.payload.scene.objects.filter(object => tracked.has(object.id) || /person|capsule/i.test(object.asset?.shape ?? "")).map(object => [object.id, previous[object.id] ?? { owner: "ai", epoch: 0 }]));
}

/** Single local authority. Checkpoints, journal and controller changes share one SQLite transaction. */
export class HistoryStore {
  readonly db: Database;
  private leaseSecret = randomBytes(32);
  constructor(path: string) {
    this.db = new Database(path, { create: true });
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS sessions(id TEXT PRIMARY KEY,generation INTEGER NOT NULL,active_branch TEXT NOT NULL,pending TEXT);
      CREATE TABLE IF NOT EXISTS branches(session TEXT NOT NULL,id TEXT NOT NULL,name TEXT NOT NULL,parent TEXT,fork_seq INTEGER NOT NULL,head_seq INTEGER NOT NULL,revision INTEGER NOT NULL,head_checkpoint TEXT NOT NULL,PRIMARY KEY(session,id));
      CREATE TABLE IF NOT EXISTS events(session TEXT NOT NULL,branch TEXT NOT NULL,seq INTEGER NOT NULL,id TEXT NOT NULL,type TEXT NOT NULL,payload TEXT NOT NULL,observers TEXT,PRIMARY KEY(session,branch,seq));
      CREATE TABLE IF NOT EXISTS checkpoints(id TEXT PRIMARY KEY,session TEXT NOT NULL,branch TEXT NOT NULL,seq INTEGER NOT NULL,world TEXT NOT NULL,controls TEXT NOT NULL,checksum TEXT NOT NULL,created_at TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS checkpoint_branch ON checkpoints(session,branch,seq);
      CREATE TABLE IF NOT EXISTS receipts(session TEXT NOT NULL,id TEXT NOT NULL,fingerprint TEXT NOT NULL,response TEXT NOT NULL,PRIMARY KEY(session,id));`);
    // A previous process's leases and unfinished GPU-side restore can never authorize this process.
    this.db.exec("UPDATE sessions SET generation=generation+1,pending=NULL");
  }
  private session(id: string) { const row = this.db.query("SELECT * FROM sessions WHERE id=?").get(id) as Session | null; if (!row) throw new HistoryError("历史会话尚未初始化", 404); return row; }
  private branch(session: string, id: string) { const row = this.db.query("SELECT * FROM branches WHERE session=? AND id=?").get(session, id) as Branch | null; if (!row) throw new HistoryError("找不到历史分支", 404); return row; }
  private checkpoint(session: string, id: string) {
    const row = this.db.query("SELECT * FROM checkpoints WHERE session=? AND id=?").get(session, id) as Checkpoint | null;
    if (!row) throw new HistoryError("找不到检查点", 404);
    const snapshot = world(JSON.parse(row.world)), controls = JSON.parse(row.controls) as Controls;
    if (row.checksum !== hash({ world: snapshot, controls, seq: row.seq, branch: row.branch })) throw new HistoryError("检查点校验和不匹配", 400);
    return { ...row, world: snapshot, controls };
  }
  private cursor(session: Session, branch = this.branch(session.id, session.active_branch)): Cursor { return { generation: session.generation, branch: branch.id, revision: branch.revision }; }
  private expect(session: Session, cursor: Cursor) {
    if (session.pending) throw new HistoryError("世界现场正在恢复，暂不接受写入");
    if (!cursor || canonicalSnapshotJson(cursor) !== canonicalSnapshotJson(this.cursor(session))) throw new HistoryError("历史状态已变化，请刷新后重试");
  }
  private receipt<T>(session: string, requestId: unknown, input: unknown, operation: () => T): T {
    const id = key(requestId, "请求 ID"), fingerprint = hash(input);
    return this.db.transaction(() => {
      const old = this.db.query("SELECT * FROM receipts WHERE session=? AND id=?").get(session, id) as { fingerprint: string; response: string } | null;
      if (old) { if (old.fingerprint !== fingerprint) throw new HistoryError("同一请求 ID 的内容不一致"); return JSON.parse(old.response) as T; }
      const result = operation();
      this.db.query("INSERT INTO receipts VALUES(?,?,?,?)").run(session, id, fingerprint, JSON.stringify(result));
      return result;
    })();
  }
  private persist(session: Session, branch: Branch, snapshot: World, controls: Controls, type: string, payload: unknown, observers: string[] | null = null) {
    const seq = branch.head_seq + 1, id = randomUUID();
    this.db.query("INSERT INTO events VALUES(?,?,?,?,?,?,?)").run(session.id, branch.id, seq, randomUUID(), type, JSON.stringify(payload), observers === null ? null : JSON.stringify(observers));
    this.db.query("INSERT INTO checkpoints VALUES(?,?,?,?,?,?,?,?)").run(id, session.id, branch.id, seq, JSON.stringify(snapshot), JSON.stringify(controls), hash({ world: snapshot, controls, seq, branch: branch.id }), new Date().toISOString());
    this.db.query("UPDATE branches SET head_seq=?,revision=revision+1,head_checkpoint=? WHERE session=? AND id=?").run(seq, id, session.id, branch.id);
    return { checkpointId: id, seq, cursor: { generation: session.generation, branch: branch.id, revision: branch.revision + 1 } };
  }
  status(sessionId: string) {
    const session = this.session(sessionId), active = this.branch(sessionId, session.active_branch);
    const branches = this.db.query("SELECT id,name,parent,fork_seq,head_seq,revision,head_checkpoint FROM branches WHERE session=? ORDER BY rowid").all(sessionId);
    const checkpoints = this.db.query("SELECT id,branch,seq,created_at FROM checkpoints WHERE session=? ORDER BY rowid DESC LIMIT 200").all(sessionId);
    return { cursor: this.cursor(session, active), pending: session.pending ? JSON.parse(session.pending).ticket as string : null, branches, checkpoints, controls: this.checkpoint(sessionId, active.head_checkpoint).controls };
  }
  readCheckpoint(sessionId: string, id: string) { return this.checkpoint(sessionId, key(id)); }
  authority(sessionId: string) { const session = this.session(sessionId), branch = this.branch(sessionId, session.active_branch); return { cursor: this.cursor(session, branch), pending: !!session.pending, headSeq: branch.head_seq, checkpointId: branch.head_checkpoint }; }
  characterProfile(sessionId: string, input: any) {
    const actor = key(input.actor);
    const fields = [input.persona, input.objective, input.knowledge];
    if (fields.some(value => typeof value !== "string" || value.length > 1200) || !input.persona.trim() || !input.objective.trim()) throw new HistoryError("请填写人物设定与目标，每项不超过 1200 字", 400);
    const withheld = input.withheld ?? "";
    if (typeof withheld !== "string" || withheld.length > 600 || withheld.split("\n").filter(line => line.trim()).length > 16) throw new HistoryError("保密词句最多 16 项、合计不超过 600 字", 400);
    return this.receipt(sessionId, input.requestId, input, () => {
      const session = this.session(sessionId); this.expect(session, input.cursor);
      const branch = this.branch(sessionId, session.active_branch), point = this.checkpoint(sessionId, branch.head_checkpoint);
      if (!point.controls[actor]) throw new HistoryError("角色未登记", 400);
      return this.persist(session, branch, point.world, point.controls, "characterProfile", { actor, persona: input.persona.trim(), objective: input.objective.trim(), knowledge: input.knowledge.trim(), withheld }, [actor]);
    });
  }
  async utterance(sessionId: string, input: any) {
    if (typeof input.text !== "string" || !input.text.trim() || input.text.length > 600) throw new HistoryError("台词应为 1–600 字", 400);
    const head = this.authority(sessionId);
    const decoded = await readWorldSnapshot(this.checkpoint(sessionId, head.checkpointId).world);
    return this.receipt(sessionId, input.requestId, input, () => {
      const lease = this.validateLease(sessionId, input.token), session = this.session(sessionId);
      const branch = this.branch(sessionId, session.active_branch), point = this.checkpoint(sessionId, branch.head_checkpoint);
      if (JSON.stringify(head.cursor) !== JSON.stringify(this.cursor(session))) throw new HistoryError("说话前现场已变化，请重新提交");
      const poses = new Map(decoded.runtime.records.map(record => [record.id, record.position]));
      const speaker = poses.get(lease.actor);
      const visible = new Set(decoded.scene.objects.filter(object => object.visible).map(object => object.id));
      if (!speaker || !visible.has(lease.actor)) throw new HistoryError("说话角色不存在或不可见");
      // ACT: explicit 12 m proximity hearing; walls and direction are not yet simulated.
      const audience = Object.keys(point.controls).filter(id => {
        const position = poses.get(id);
        return visible.has(id) && position && Math.hypot(position[0] - speaker[0], position[2] - speaker[2]) <= 12;
      });
      const result = this.persist(session, branch, point.world, point.controls, "utterance", {
        actor: lease.actor, source: lease.owner, epoch: lease.epoch, text: input.text.trim(),
        replyTo: input.replyTo ?? null, hearing: "proximity-12m-no-occlusion", model: input.model ?? null,
      }, audience);
      return { ...result, audience };
    });
  }
  initialize(sessionId: string, input: any) {
    const snapshot = world(input.world);
    return this.receipt(sessionId, input.requestId, input, () => {
      if (this.db.query("SELECT id FROM sessions WHERE id=?").get(sessionId)) throw new HistoryError("会话已存在，请刷新历史");
      this.db.query("INSERT INTO sessions VALUES(?,0,'main',NULL)").run(sessionId);
      this.db.query("INSERT INTO branches VALUES(?,'main','主线',NULL,-1,-1,0,'')").run(sessionId);
      return this.persist(this.session(sessionId), this.branch(sessionId, "main"), snapshot, controlsFor(snapshot), "checkpoint", {});
    });
  }
  save(sessionId: string, input: any) {
    const snapshot = world(input.world);
    return this.receipt(sessionId, input.requestId, input, () => {
      const session = this.session(sessionId); this.expect(session, input.cursor);
      const branch = this.branch(sessionId, session.active_branch), previous = this.checkpoint(sessionId, branch.head_checkpoint);
      const controls = controlsFor(snapshot, previous.controls);
      const type = input.change?.type ?? "checkpoint";
      let observers: string[] | null = null;
      if (type === "transfer") {
        const actor = key(input.change.actor), control = controls[actor];
        if (!control || !["human", "ai"].includes(input.change.owner)) throw new HistoryError("控制权目标无效", 400);
        const suspendedTracks = input.change.suspendedTracks ?? [];
        if (!Array.isArray(suspendedTracks) || suspendedTracks.length > 4096 || suspendedTracks.some((id: unknown) => typeof id !== "string" || id.length > 512)) throw new HistoryError("暂停动线信息无效", 400);
        controls[actor] = { owner: input.change.owner, epoch: control.epoch + 1, ...(input.change.owner === "human" ? { suspendedTracks } : {}) };
      } else if (type === "observation") {
        if (typeof input.change.text !== "string" || !input.change.text.trim() || input.change.text.length > 4000 || !Array.isArray(input.change.observers) || !input.change.observers.length || input.change.observers.some((id: unknown) => typeof id !== "string" || !controls[id])) throw new HistoryError("观察者或内容无效", 400);
        observers = [...new Set<string>(input.change.observers)];
      } else if (type !== "checkpoint") throw new HistoryError("不支持的历史事件", 400);
      return this.persist(session, branch, snapshot, controls, type, input.change ?? {}, observers);
    });
  }
  fork(sessionId: string, input: any) {
    return this.receipt(sessionId, input.requestId, input, () => {
      const session = this.session(sessionId); this.expect(session, input.cursor);
      const source = this.checkpoint(sessionId, key(input.checkpointId)), id = randomUUID();
      const name = key(input.name, "分支名"); if (name.length > 80) throw new HistoryError("分支名过长", 400);
      this.db.query("INSERT INTO branches VALUES(?,?,?,?,?,?,0,'')").run(sessionId, id, name, source.branch, source.seq, source.seq);
      const result = this.persist(session, this.branch(sessionId, id), source.world, source.controls, "fork", { parent: source.branch, checkpointId: source.id });
      return { ...result, branchId: id, cursor: this.cursor(session) };
    });
  }
  prepareRestore(sessionId: string, input: any) {
    return this.receipt(sessionId, input.requestId, input, () => {
      const session = this.session(sessionId); this.expect(session, input.cursor);
      const checkpoint = this.checkpoint(sessionId, key(input.checkpointId));
      if (this.branch(sessionId, checkpoint.branch).head_checkpoint !== checkpoint.id) throw new HistoryError("请先从旧检查点创建分支，再恢复分支，避免覆盖后续历史");
      const ticket = randomUUID();
      this.db.query("UPDATE sessions SET generation=generation+1,pending=? WHERE id=?").run(JSON.stringify({ ticket, checkpointId: checkpoint.id }), sessionId);
      return { ticket, checkpoint, cursor: this.cursor(this.session(sessionId)) };
    });
  }
  finishRestore(sessionId: string, input: any, commit: boolean) {
    return this.receipt(sessionId, input.requestId, { ...input, commit }, () => {
      const session = this.session(sessionId), pending = session.pending && JSON.parse(session.pending);
      if (!pending || pending.ticket !== input.ticket) throw new HistoryError("恢复凭据已失效，请刷新历史");
      this.db.query("UPDATE sessions SET pending=NULL WHERE id=?").run(sessionId);
      if (!commit) return { cursor: this.cursor(this.session(sessionId)) };
      const checkpoint = this.checkpoint(sessionId, pending.checkpointId);
      this.db.query("UPDATE sessions SET active_branch=? WHERE id=?").run(checkpoint.branch, sessionId);
      return this.persist(this.session(sessionId), this.branch(sessionId, checkpoint.branch), checkpoint.world, checkpoint.controls, "restore", { checkpointId: checkpoint.id });
    });
  }
  lease(sessionId: string, input: any) {
    const session = this.session(sessionId); this.expect(session, input.cursor);
    const branch = this.branch(sessionId, session.active_branch), control = this.checkpoint(sessionId, branch.head_checkpoint).controls[key(input.actor)];
    if (!control || control.owner !== input.owner) throw new HistoryError("角色控制权不匹配");
    const payload = Buffer.from(JSON.stringify({ sessionId, actor: input.actor, owner: control.owner, epoch: control.epoch, cursor: this.cursor(session), expires: Date.now() + 300000 })).toString("base64url");
    return { token: payload + "." + createHmac("sha256", this.leaseSecret).update(payload).digest("base64url") };
  }
  command(sessionId: string, input: any) {
    const snapshot = world(input.world);
    return this.receipt(sessionId, input.requestId, input, () => {
      const lease = this.validateLease(sessionId, input.token), session = this.session(sessionId);
      const branch = this.branch(sessionId, session.active_branch), controls = this.checkpoint(sessionId, branch.head_checkpoint).controls;
      const nextControls = controlsFor(snapshot, controls);
      if (!nextControls[lease.actor]) throw new HistoryError("任务角色已不存在");
      return this.persist(session, branch, snapshot, nextControls, "command", { actor: lease.actor, owner: lease.owner, epoch: lease.epoch, action: input.action ?? null });
    });
  }
  validateLease(sessionId: string, token: unknown) {
      if (typeof token !== "string" || token.length > 8192) throw new HistoryError("任务凭据无效", 400);
      const [payload, signature, extra] = token.split(".");
      const expected = createHmac("sha256", this.leaseSecret).update(payload!).digest();
      const actual = Buffer.from(signature ?? "", "base64url");
      if (extra || actual.length !== expected.length || !timingSafeEqual(actual, expected)) throw new HistoryError("任务凭据无效或属于旧服务进程");
      const lease = JSON.parse(Buffer.from(payload!, "base64url").toString()), session = this.session(sessionId);
      this.expect(session, lease.cursor);
      const branch = this.branch(sessionId, session.active_branch), controls = this.checkpoint(sessionId, branch.head_checkpoint).controls;
      if (lease.sessionId !== sessionId || lease.expires < Date.now() || controls[lease.actor]?.owner !== lease.owner || controls[lease.actor]?.epoch !== lease.epoch) throw new HistoryError("任务控制权已失效");
      return lease as { sessionId: string; actor: string; owner: "human" | "ai"; epoch: number; cursor: Cursor; expires: number };
  }
  history(sessionId: string, input: any) {
    const checkpoint = this.checkpoint(sessionId, key(input.checkpointId)), ranges: { branch: string; max: number }[] = [];
    let branch = this.branch(sessionId, checkpoint.branch), max = checkpoint.seq;
    for (let depth = 0; ; depth++) {
      if (depth >= 128) throw new HistoryError("分支层级过深", 400);
      ranges.unshift({ branch: branch.id, max });
      if (!branch.parent) break;
      max = Math.min(max, branch.fork_seq); branch = this.branch(sessionId, branch.parent);
    }
    const after = Number.isSafeInteger(input.after) ? input.after : -1, limit = Math.min(500, Math.max(1, Number.isSafeInteger(input.limit) ? input.limit : 100));
    const actor = input.actor ? key(input.actor) : undefined;
    if (actor && !checkpoint.controls[actor]) throw new HistoryError("检查点中没有该角色", 400);
    const events = ranges.flatMap(range => this.db.query("SELECT branch,seq,id,type,payload,observers FROM events WHERE session=? AND branch=? AND seq>? AND seq<=? AND (? IS NULL OR observers IS NULL OR EXISTS(SELECT 1 FROM json_each(events.observers) WHERE value=?)) ORDER BY seq LIMIT ?").all(sessionId, range.branch, after, range.max, actor ?? null, actor ?? null, limit) as any[]).slice(0, limit).map(event => ({ ...event, payload: JSON.parse(event.payload), observers: event.observers && JSON.parse(event.observers) }));
    return { checkpointId: checkpoint.id, throughSeq: checkpoint.seq, events, nextAfter: events.at(-1)?.seq ?? after };
  }
  close() { this.db.close(); }
}
