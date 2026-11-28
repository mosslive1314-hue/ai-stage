import { readFileSync } from "node:fs";
import { HistoryError } from "./historyStore";

/** The same private reasoning connection is used by actions and spoken-text proposals. */
export async function requestActorModel(configPath: string, messages: { role: string; content: string }[], schema: unknown, validate: () => unknown) {
  let config: { url: string; token: string; model: string };
  try { config = JSON.parse(readFileSync(configPath, "utf8")); }
  catch { throw new HistoryError("尚未配置私有角色模型连接", 503); }
  const url = new URL(config.url);
  if (url.protocol !== "http:" || url.hostname !== "127.0.0.1" || url.username || url.password || url.search || url.hash || !config.token || typeof config.model !== "string") throw new HistoryError("角色模型连接配置无效", 503);
  const headers = { authorization: `Bearer ${config.token}`, "content-type": "application/json", connection: "close" };
  const started = performance.now();
  try {
    const counted = await fetch(url.origin + "/tokenize", { method: "POST", headers, signal: AbortSignal.timeout(10000), body: JSON.stringify({ model: config.model, messages, add_generation_prompt: true }) });
    if (!counted.ok) throw new HistoryError("角色模型分词服务不可用", 502);
    const budget = await counted.json() as { count: number; max_model_len: number };
    if (!Number.isSafeInteger(budget.count) || budget.count < 0 || !Number.isSafeInteger(budget.max_model_len)) throw new HistoryError("角色模型上下文预算无效", 502);
    if (budget.count + 512 > budget.max_model_len) throw new HistoryError("角色上下文过长，请缩短设定或历史", 413);
    validate();
    const response = await fetch(url.href.replace(/\/$/, "") + "/chat/completions", {
      method: "POST", headers, signal: AbortSignal.timeout(90000),
      body: JSON.stringify({ model: config.model, max_tokens: 512, temperature: 0, chat_template_kwargs: { thinking: false }, messages,
        response_format: { type: "json_schema", json_schema: { name: "actor_intent", strict: true, schema } } }),
    });
    validate();
    if (!response.ok) throw new HistoryError(`角色模型请求失败（HTTP ${response.status}）`, 502);
    const result = await response.json() as any, choice = result.choices?.[0];
    let value: any;
    try { value = JSON.parse(choice?.message?.content); } catch { throw new HistoryError("角色模型没有返回完整 JSON", 502); }
    if (choice.finish_reason !== "stop" || result.model !== config.model) throw new HistoryError("角色模型输出不完整或模型不匹配", 502);
    validate();
    return { value, model: result.model as string, seconds: (performance.now() - started) / 1000 };
  } catch (error) {
    if (error instanceof HistoryError) throw error;
    throw new HistoryError("角色模型连接失败或超时", 502);
  }
}
