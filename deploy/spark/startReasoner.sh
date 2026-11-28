#!/usr/bin/env bash
set -euo pipefail
stage_root="${AI_STAGE_REMOTE_ROOT:-$HOME/ai-stage}"
model_dir="$stage_root/models/qwen3-4b-instruct"
sage_container="${AI_STAGE_SAGE_CONTAINER:-ai-stage-sage-native}"
python3 - "$model_dir" <<'PY'
import json,pathlib,sys
root=pathlib.Path(sys.argv[1])
index=json.loads((root/'model.safetensors.index.json').read_text())['weight_map']
assert all((root/name).is_file() for name in set(index.values())), 'Model shards are incomplete'
PY
mkdir -p "$stage_root/runtime"
umask 077
if [[ ! -f "$stage_root/runtime/backend.env" ]]; then
  python3 - "$stage_root/runtime" <<'PY'
import pathlib,secrets,sys
root=pathlib.Path(sys.argv[1]);token=secrets.token_urlsafe(32)
(root/'backend.env').write_text('VLLM_API_KEY='+token+'\n')
(root/'sage.env').write_text('SAGE_BACKEND_API_KEY='+token+'\n')
PY
fi
docker network inspect ai-stage >/dev/null 2>&1 || docker network create ai-stage >/dev/null
if [[ "$(docker inspect --format '{{with index .NetworkSettings.Networks "ai-stage"}}yes{{end}}' "$sage_container")" != yes ]]; then
  docker network connect ai-stage "$sage_container"
fi
if docker container inspect ai-stage-reasoner >/dev/null 2>&1; then
  echo 'Reasoner container already exists; inspect its status before replacing it.' >&2
  exit 1
fi
docker run -d --name ai-stage-reasoner --gpus device=0 --shm-size=8g \
  --network "container:$sage_container" --user "$(id -u):$(id -g)" \
  -e HOME=/workspace -e USER="$(id -un)" -e LOGNAME="$(id -un)" \
  -e HF_HOME=/workspace/cache/huggingface -e TORCHINDUCTOR_CACHE_DIR=/workspace/cache/torchInductor \
  --env-file "$stage_root/runtime/backend.env" -v "$stage_root:/workspace" \
  --entrypoint python nvcr.io/nvidia/vllm:26.02-py3 \
  -m vllm.entrypoints.openai.api_server --model /workspace/models/qwen3-4b-instruct \
  --served-model-name ai-stage-reasoner --host 0.0.0.0 --port 19320 \
  --dtype bfloat16 --max-model-len 4096 --max-num-seqs 2 \
  --gpu-memory-utilization 0.15 --enforce-eager --disable-log-requests
