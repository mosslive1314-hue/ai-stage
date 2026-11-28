#!/usr/bin/env bash
set -euo pipefail
stage_root="${AI_STAGE_REMOTE_ROOT:-$HOME/ai-stage}"
python_index="${AI_STAGE_PYTHON_INDEX:-https://pypi.tuna.tsinghua.edu.cn/simple}"
mkdir -p "$stage_root/models" "$stage_root/logs"
test -x "$stage_root/download-env/bin/python" || python3 -m venv "$stage_root/download-env"
PIP_CONFIG_FILE=/dev/null "$stage_root/download-env/bin/python" -m pip install \
  --retries 1 --timeout 30 --index-url "$python_index" modelscope==1.40.3
# The upstream snapshot includes ~32 GiB of training optimizer state.
# Keep inference assets and resume incomplete weight files without downloading it.
"$stage_root/download-env/bin/modelscope" download Shanghai_AI_Laboratory/Sage-Interaction \
  --local-dir "$stage_root/models/sage-interaction" --exclude 'resume/*' --max-workers 4
