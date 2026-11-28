#!/usr/bin/env bash
set -euo pipefail

# Run on the allocated DGX Spark. Credentials are supplied by SSH, never here.
stage_root="${AI_STAGE_REMOTE_ROOT:-$HOME/ai-stage}"
source_revision=d3bc2703e0e7f4ec357fc3c73153dd9e9332f9d3
base_image=nvcr.io/nvidia/pytorch:25.02-py3
container=ai-stage-sage
python_index="${AI_STAGE_PYTHON_INDEX:-https://mirrors.aliyun.com/pypi/simple}"
mkdir -p "$stage_root"/{vendor,runtime,models,logs}
cp "$(dirname "${BASH_SOURCE[0]}")/pipIpv4.py" "$stage_root/runtime/pipIpv4.py"

if [[ ! -d "$stage_root/vendor/Sage-Interaction/.git" ]]; then
  git clone --depth 1 --filter=blob:none --sparse https://github.com/InternLM/Sage-Interaction.git "$stage_root/vendor/Sage-Interaction"
fi
git -C "$stage_root/vendor/Sage-Interaction" sparse-checkout set demo
actual_revision=$(git -C "$stage_root/vendor/Sage-Interaction" rev-parse HEAD)
if [[ "$actual_revision" != "$source_revision" ]]; then
  printf 'Expected Sage revision %s; found %s. Review before updating.\n' "$source_revision" "$actual_revision" >&2
  exit 1
fi

if docker container inspect "$container" >/dev/null 2>&1; then
  # Do not silently reuse a similarly named container from another project.
  expected_mount="$stage_root:/workspace"
  actual_mount=$(docker inspect --format '{{range .Mounts}}{{.Source}}:{{.Destination}}{{end}}' "$container")
  [[ "$actual_mount" == "$expected_mount" ]] || { echo 'Unexpected container mounts' >&2; exit 1; }
  [[ "$(docker inspect --format '{{.State.Running}}' "$container")" == true ]] || docker start "$container" >/dev/null
else
  docker run -d --name "$container" --gpus device=0 --shm-size=8g \
    --user "$(id -u):$(id -g)" -e HOME=/workspace -e HF_HOME=/workspace/cache/huggingface \
    -v "$stage_root:/workspace" -p 127.0.0.1:18080:18080 \
    --entrypoint /bin/bash "$base_image" -lc 'sleep infinity'
fi

# The official cu128 index has no torch 2.8.0 wheel for this ARM64 environment.
# This variant needs model-level validation; it is not an upstream lock change.
sed -E '/^(torch|torchaudio)==/s/2\.8\.0/2.9.1/' \
  "$stage_root/vendor/Sage-Interaction/demo/requirements.txt" > "$stage_root/runtime/requirements.arm64.txt"

docker exec -e PIP_CONFIG_FILE=/dev/null -e AI_STAGE_PYTHON_INDEX="$python_index" "$container" bash -lc '
  set -euo pipefail
  test -x /workspace/venv/bin/python || python -m venv /workspace/venv
  /workspace/venv/bin/python /workspace/runtime/pipIpv4.py install --retries 1 --timeout 30 --index-url "$AI_STAGE_PYTHON_INDEX" --upgrade pip setuptools wheel packaging ninja
  if test -f /workspace/wheels/torch-2.9.1+cu128-cp312-cp312-manylinux_2_28_aarch64.whl; then
    cd /workspace/wheels
    printf "%s\n" "1176f250311fa95cc3bca8077af323e0d73ea385ba266e096af82e7e2b91f256  torch-2.9.1+cu128-cp312-cp312-manylinux_2_28_aarch64.whl" "59f70f6aa6a7e77a1fd51756d7d25fec22bead0b50ce7bed4ede75a5fa6b21d1  torchaudio-2.9.1-cp312-cp312-manylinux_2_28_aarch64.whl" | sha256sum --check
    /workspace/venv/bin/python /workspace/runtime/pipIpv4.py install --no-deps ./*.whl
  else
    /workspace/venv/bin/python /workspace/runtime/pipIpv4.py install --no-deps --retries 1 --timeout 30 torch==2.9.1 torchaudio==2.9.1 --index-url https://download.pytorch.org/whl/cu128
  fi
  /workspace/venv/bin/python /workspace/runtime/pipIpv4.py install --retries 1 --timeout 30 --index-url "$AI_STAGE_PYTHON_INDEX" -r /workspace/runtime/requirements.arm64.txt
'

echo 'Dependencies installed. Model loading and speech readiness still require validation.'
