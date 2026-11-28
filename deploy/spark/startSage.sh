#!/usr/bin/env bash
set -euo pipefail
stage_root="${AI_STAGE_REMOTE_ROOT:-$HOME/ai-stage}"
container="${AI_STAGE_SAGE_CONTAINER:-ai-stage-sage-native}"
python=/workspace/sage-native-venv/bin/python
if docker exec "$container" pgrep -f '^/workspace/sage-native-venv/bin/python /workspace/vendor/Sage-Interaction/demo/launch.py --config /workspace/runtime/sage-config[.]json( |$)' >/dev/null; then
  echo 'Sage is already running or preparing a session.'
  exit 0
fi
test -f "$stage_root/runtime/sage.env" || { echo 'Start the private reasoner first.' >&2; exit 1; }
test -f "$stage_root/runtime/voiceRef.wav" || { echo 'An authorized voice reference WAV is required.' >&2; exit 1; }
python3 - "$stage_root" "${AI_STAGE_SAGE_WORLD_TASKS:-0}" <<'PY'
import json,pathlib,sys
root=pathlib.Path(sys.argv[1])
cfg=json.loads((root/'vendor/Sage-Interaction/demo/config.example.json').read_text())
assert 'gateway_bind_host' in cfg, 'Apply sageGatewayBind.patch first'
cfg.update(checkpoint='/workspace/models/sage-interaction',tts_base='/workspace/models/sage-interaction',prompt_wav='/workspace/runtime/voiceRef.wav',backend_base_url='http://127.0.0.1:19320/v1',backend_model_name='ai-stage-reasoner',backend_max_tokens=512,backend_thinking=False,gateway_bind_host='0.0.0.0',port=18080,ready_timeout=600)
if sys.argv[2] == '1':
    assert (root/'runtime/worldBridge.sock').exists(), 'Private world SSH bridge is required'
    assert (root/'runtime/worldBridge.env').is_file(), 'Private world bridge credentials are required'
    cfg.update(backend_base_url='http://127.0.0.1:19321/v1',backend_model_name='ai-stage-world-executor',backend_timeout_seconds=125)
(root/'runtime/sage-config.json').write_text(json.dumps(cfg,ensure_ascii=False,indent=2))
PY
docker exec --detach -e USER="$(id -un)" -e LOGNAME="$(id -un)" -e AI_STAGE_SAGE_WORLD_TASKS="${AI_STAGE_SAGE_WORLD_TASKS:-0}" \
  -e TORCH_COMPILE_DISABLE=1 -e SAGE_DEMO_PYTHON="$python" "$container" bash -lc '
    set -a
    . /workspace/runtime/sage.env
    if [[ "$AI_STAGE_SAGE_WORLD_TASKS" == 1 ]]; then . /workspace/runtime/worldBridge.env; fi
    set +a
    cd /workspace/vendor/Sage-Interaction/demo
    exec bash start_demo.sh --config /workspace/runtime/sage-config.json --gpu 0 --instances 1 > /workspace/logs/sage-launch.log 2>&1
  '
echo 'Sage startup dispatched. Read logs/sage-launch.log and /api/health before claiming readiness.'
