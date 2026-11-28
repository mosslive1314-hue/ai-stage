"""Exercise the real JSON response contract used by Sage's delegation backend."""
import json
import os
import time
import urllib.request

base = os.environ["AI_STAGE_BACKEND_URL"].rstrip("/")
key = os.environ["AI_STAGE_BACKEND_API_KEY"]
model = os.environ.get("AI_STAGE_BACKEND_MODEL", "ai-stage-reasoner")
headers = {"Authorization": "Bearer " + key, "Content-Type": "application/json"}
request = urllib.request.Request(base + "/models", headers=headers)
with urllib.request.urlopen(request, timeout=15) as response:
    models = json.load(response)
assert model in [entry["id"] for entry in models["data"]], "Configured model is absent"
payload = {
    "model": model,
    "messages": [
        {"role": "system", "content": "请用中文简短回答。不能声称已经执行任何外部操作。"},
        {"role": "user", "content": json.dumps({"type": "delegate", "task_id": "deployment-probe", "query": "如何确认角色真的走到了门口？"}, ensure_ascii=False)},
    ],
    "max_tokens": 256,
    "temperature": 0.3,
    "chat_template_kwargs": {"thinking": False, "reasoning_effort": 10},
    "response_format": {
        "type": "json_schema",
        "json_schema": {
            "name": "spoken_answer",
            "strict": True,
            "schema": {
                "type": "object",
                "properties": {"content": {"type": "string", "minLength": 1, "maxLength": 180}},
                "required": ["content"],
                "additionalProperties": False,
            },
        },
    },
}
started = time.monotonic()
request = urllib.request.Request(base + "/chat/completions", data=json.dumps(payload).encode(), headers=headers)
with urllib.request.urlopen(request, timeout=180) as response:
    result = json.load(response)
answer = json.loads(result["choices"][0]["message"]["content"])
assert set(answer) == {"content"} and isinstance(answer["content"], str)
assert 1 <= len(answer["content"]) <= 180
print(json.dumps({"model": model, "jsonSchemaPassed": True, "seconds": round(time.monotonic() - started, 3), "answer": answer}, ensure_ascii=False, indent=2))
