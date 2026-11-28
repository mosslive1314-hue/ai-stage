import { randomUUID } from "node:crypto";
const config = await Bun.file("experiments/sessionHistory/data/connection.json").json();
const sage = await Bun.file("experiments/sessionHistory/data/sageConnection.json").json();
async function call(path: string, token: string, body?: unknown) {
  const response = await fetch(config.url + path, { method: body ? "POST" : "GET", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(5000) });
  return { status: response.status, value: await response.json() };
}
const sessionId = "editorSession";
const history = (op: string, extra: object = {}) => call("/api/history", config.token, { op, sessionId, ...extra });
const before = await history("status"), requestId = randomUUID();
const cancelled = await history("sageCancel", { taskRequestId: requestId });
const late = await history("sagePlan", { requestId, actor: "0cb31b0b-8f7e-4e9b-8f36-8292da28878d", cursor: before.value.cursor, objective: "Look at the prop box." });
const callbackModels = await call("/v1/models", sage.callbackToken);
const adminCannotCallback = await call("/v1/models", config.token);
const callbackCannotHistory = await call("/api/history", sage.callbackToken, { op: "status", sessionId });
const unsolicited = await call("/v1/chat/completions", sage.callbackToken, { messages: [{ role: "user", content: JSON.stringify({ type: "delegate", task_id: "task_0123456789ab", query: "walk" }) }] });
const after = await history("status");
const report = { cancelled, late, callbackModels, adminCannotCallback, callbackCannotHistory, unsolicited, cursorBefore: before.value.cursor, cursorAfter: after.value.cursor, cursorUnchanged: JSON.stringify(before.value.cursor) === JSON.stringify(after.value.cursor) };
await Bun.write("experiments/actorIntegration/sageGuardsEvidence.json", JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
if (cancelled.status !== 200 || late.status !== 409 || callbackModels.status !== 200 || adminCannotCallback.status !== 401 || callbackCannotHistory.status !== 401 || unsolicited.status !== 409 || !report.cursorUnchanged) throw new Error("Sage guard verification failed");
