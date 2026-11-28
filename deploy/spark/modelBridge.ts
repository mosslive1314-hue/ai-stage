// Private transport only: the model still validates its own Bearer credential.
const host = process.env.AI_STAGE_MODEL_HOST;
if (!host || !/^172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}$/.test(host)) throw new Error("需要明确的 Docker 私有模型地址");
Bun.serve({ hostname: "127.0.0.1", port: 15320, idleTimeout: 120,
  async fetch(request) {
    const url = new URL(request.url);
    if (!((url.pathname === "/v1/models" && request.method === "GET") || (["/tokenize", "/v1/chat/completions"].includes(url.pathname) && request.method === "POST"))) return new Response(null, { status: 404 });
    if (!request.headers.get("authorization")?.startsWith("Bearer ")) return new Response(null, { status: 401 });
    try {
      const headers = new Headers({ authorization: request.headers.get("authorization")!, "content-type": "application/json" });
      const response = await fetch(`http://${host}:19320${url.pathname}`, { method: request.method, headers, body: request.method === "POST" ? await request.arrayBuffer() : undefined, signal: AbortSignal.timeout(120000) });
      return new Response(response.body, { status: response.status, headers: { "content-type": response.headers.get("content-type") ?? "application/json", "cache-control": "no-store" } });
    } catch { return Response.json({ error: "私有模型连接失败" }, { status: 503 }); }
  },
});
console.log("AI Stage private model transport: 127.0.0.1:15320");
