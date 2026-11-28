#!/usr/bin/env bash
set -euo pipefail
umask 077
root=${AI_STAGE_NODE_ROOT:-/home/Developer/ai-stage}
container=ai-stage-sage-native
if docker exec "$container" pgrep -f '^/workspace/sage-native-venv/bin/python /workspace/vendor/Sage-Interaction/demo/launch.py --config /workspace/runtime/nodeSage.json' >/dev/null; then
 echo 'Node Sage is already running; check its health before use.'; exit 0
fi
python3 - "$root" <<'PY'
import json,pathlib,secrets,os,sys
r=pathlib.Path(sys.argv[1]);p=r/'webData/history/sageConnection.json'
if not p.exists():
 fd=os.open(p,os.O_CREAT|os.O_EXCL|os.O_WRONLY,0o600)
 with os.fdopen(fd,'w') as f:json.dump({'url':'ws://127.0.0.1:15382/ws','callbackToken':secrets.token_hex(32)},f)
v=json.loads(p.read_text());env=r/'runtime/nodeWorld.env'
env.write_text('SAGE_BACKEND_API_KEY='+v['callbackToken']+'\n');env.chmod(0o600)
cfg=json.loads((r/'vendor/Sage-Interaction/demo/config.example.json').read_text())
cfg.update(checkpoint='/workspace/models/sage-interaction',tts_base='/workspace/models/sage-interaction',prompt_wav='/workspace/runtime/voiceRef.wav',backend_base_url='http://127.0.0.1:19322/v1',backend_model_name='ai-stage-world-executor',backend_max_tokens=512,backend_thinking=False,backend_timeout_seconds=125,gateway_bind_host='0.0.0.0',port=18082,worker_port=19312,ready_timeout=600)
(r/'runtime/nodeSage.json').write_text(json.dumps(cfg))
PY
docker exec --detach -e AI_STAGE_WORLD_SOCKET=/workspace/runtime/nodeWorld.sock -e AI_STAGE_WORLD_PORT=19322 "$container" /workspace/sage-native-venv/bin/python /workspace/runtime/worldBridge.py
docker exec --detach -e USER="$(id -un)" -e LOGNAME="$(id -un)" -e TORCH_COMPILE_DISABLE=1 -e PYTHONNOUSERSITE=1 -e PYTHONDONTWRITEBYTECODE=1 "$container" bash -lc '
 set -a
 . /workspace/runtime/sage.env
 . /workspace/runtime/nodeWorld.env
 set +a
 cd /workspace/vendor/Sage-Interaction/demo
 exec /workspace/sage-native-venv/bin/python launch.py --config /workspace/runtime/nodeSage.json --gpu 0 --instances 1 > /workspace/logs/nodeSage.log 2>&1
'
echo 'Independent node Sage startup dispatched; original Sage is unchanged.'
