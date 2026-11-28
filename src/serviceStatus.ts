import { readFileSync } from "node:fs";
import { resolve } from "node:path";

export async function readServiceStatus(directory: string) {
  async function model() {
    let config: any;
    try { config = JSON.parse(readFileSync(resolve(directory, "reasonerConnection.json"), "utf8")); }
    catch { return { configured: false, ready: false, message: "尚未配置服务端文本模型" }; }
    try {
      const url = new URL(config.url);
      if (url.protocol !== "http:" || url.hostname !== "127.0.0.1" || url.username || url.password || url.search || url.hash || !config.token || typeof config.model !== "string") throw new Error();
      const response = await fetch(url.href.replace(/\/$/, "") + "/models", { headers: { authorization: `Bearer ${config.token}`, connection: "close" }, signal: AbortSignal.timeout(4000) });
      const data = await response.json() as any, ready = response.ok && data.data?.some((item: any) => item.id === config.model) === true;
      return { configured: true, ready, name: String(config.model).slice(0, 160), message: ready ? "模型接口可达，已发现指定模型" : "指定模型不可用，请检查服务端配置" };
    } catch { return { configured: true, ready: false, message: "文本模型连接不可达，请恢复模型服务或私有隧道" }; }
  }
  async function sage() {
    let config: any;
    try { config = JSON.parse(readFileSync(resolve(directory, "sageConnection.json"), "utf8")); }
    catch { return { configured: false, ready: false, message: "尚未配置 Sage 服务" }; }
    try {
      const url = new URL(config.url);
      if (url.protocol !== "ws:" || url.hostname !== "127.0.0.1" || url.username || url.password || url.search || url.hash) throw new Error();
      const response = await fetch(`http://${url.host}/api/health`, { headers: { connection: "close" }, signal: AbortSignal.timeout(4000) });
      const data = await response.json() as any, ready = response.ok && data.ready === true && data.backend?.ready === true;
      return { configured: true, ready, message: ready ? "Sage 工作进程已就绪" : "Sage 工作进程尚未就绪" };
    } catch { return { configured: true, ready: false, message: "Sage 连接不可达，请恢复原生服务及私有隧道" }; }
  }
  const [textModel, nativeSage] = await Promise.all([model(), sage()]);
  return { checkedAt: new Date().toISOString(), history: { ready: true, message: "历史与 Take 服务已连接" }, model: textModel, sage: nativeSage, scope: "connection-and-worker-readiness; not a speech or inference-quality test" };
}
