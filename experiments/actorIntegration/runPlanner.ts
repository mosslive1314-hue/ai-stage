import { readWorldSnapshot } from "../../vendor/Toonflow-app-master/packages/nodes/trumanMap/src/worldSnapshot";
const config = await Bun.file("experiments/actorIntegration/data/connection.json").json();
const sessionId = "actor-" + crypto.randomUUID();
async function request(op: string, input: Record<string, unknown> = {}) {
  const response = await fetch(config.url + "/api/history", { method: "POST", headers: { authorization: `Bearer ${config.token}`, "content-type": "application/json" }, body: JSON.stringify({ op, sessionId, requestId: crypto.randomUUID(), ...input }) });
  const result = await response.json() as any;
  if (!response.ok) throw Object.assign(new Error(result.error), { status: response.status });
  return result;
}
const ensure = (value: unknown, message: string) => { if (!value) throw new Error(message); };
async function rejects(operation: () => Promise<unknown>) {
  try { await operation(); } catch (error: any) { ensure(error.status === 409, String(error)); return true; }
  throw new Error("Expected stale authority rejection");
}
const world = await Bun.file("experiments/snapshotProtocol/worldSnapshot.json").json();
const { scene, runtime } = await readWorldSnapshot(world);
await request("initialize", { world });
let state = await request("status");
const actor = Object.keys(state.controls)[0]!;
const position = runtime.records.find(record => record.id === actor)!.position;
const target = scene.objects.filter(object => object.id !== actor && object.visible).map(object => ({ object, p: runtime.records.find(record => record.id === object.id)!.position })).filter(value => Math.hypot(value.p[0] - position[0], value.p[2] - position[2]) < 10).sort((a, b) => Math.hypot(a.p[0] - position[0], a.p[2] - position[2]) - Math.hypot(b.p[0] - position[0], b.p[2] - position[2]))[0]!.object;
const objective = `走到 ${target.name} 旁边。现在只提出下一步行动，不要声称已经走到。`;
const requestId = crypto.randomUUID(), input = { cursor: state.cursor, actor, objective, requestId };
const [proposal, duplicate] = await Promise.all([request("actorPlan", input), request("actorPlan", input)]);
ensure(JSON.stringify(proposal) === JSON.stringify(duplicate), "Duplicate inference response differs");
ensure(proposal.status === "proposed" && proposal.executed === false && proposal.model === "ai-stage-reasoner", "Invalid proposal status");
ensure(proposal.intent.kind === "walk" && proposal.intent.target === target.id, "Model did not choose requested legal target");
const initial = await request("status");
ensure(initial.cursor.revision === state.cursor.revision, "Planning modified world history");
await request("validateLease", { token: proposal.token });
await request("save", { cursor: state.cursor, world, change: { type: "transfer", actor, owner: "human", suspendedTracks: [] } });
const cachedAfterTakeoverRejected = await rejects(() => request("actorPlan", input));
const oldLeaseRejected = await rejects(() => request("validateLease", { token: proposal.token }));
state = await request("status");
const humanProposalRejected = await rejects(() => request("actorPlan", { cursor: state.cursor, actor, objective }));
await request("save", { cursor: state.cursor, world, change: { type: "transfer", actor, owner: "ai", suspendedTracks: [] } });
state = await request("status");
const pending = request("actorPlan", { cursor: state.cursor, actor, objective }).then(value => ({ value, error: null }), (error: any) => ({ value: null, error: { status: error.status, message: error.message } }));
await Bun.sleep(200);
await request("save", { cursor: state.cursor, world, change: { type: "transfer", actor, owner: "human", suspendedTracks: [] } });
const late = await pending;
ensure(late.error?.status === 409, "Late inference was not fenced after takeover");
const report = { sessionId, actor, target: { id: target.id, name: target.name }, objective, proposal: { ...proposal, token: "[private lease omitted]" }, duplicateRequestEqual: true, planningDidNotWriteWorld: true, cachedAfterTakeoverRejected, oldLeaseRejected, humanProposalRejected, inFlightAfterTakeoverRejected: true, lateError: late.error, executionVerified: false, sageDelegationToWorldVerified: false };
await Bun.write("experiments/actorIntegration/plannerEvidence.json", JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
