#!/usr/bin/env bash
set -euo pipefail
stage_root="${AI_STAGE_REMOTE_ROOT:-$HOME/ai-stage}"
mkdir -p "$stage_root/wheels"
cd "$stage_root/wheels"
# These hashes come from the official PyTorch wheel index, not the mirror.
while read -r filename expected; do
  if [[ -f "$filename" ]] && [[ "$(sha256sum "$filename" | cut -d ' ' -f 1)" == "$expected" ]]; then
    continue
  fi
  curl -4 -fL --connect-timeout 15 --max-time 600 \
    "https://mirrors.aliyun.com/pytorch-wheels/cu128/${filename/+/%2B}" -o "$filename.mirror-part"
  printf '%s  %s\n' "$expected" "$filename.mirror-part" | sha256sum --check
  mv "$filename.mirror-part" "$filename"
done <<'WHEELS'
torch-2.9.1+cu128-cp312-cp312-manylinux_2_28_aarch64.whl 1176f250311fa95cc3bca8077af323e0d73ea385ba266e096af82e7e2b91f256
torchaudio-2.9.1-cp312-cp312-manylinux_2_28_aarch64.whl 59f70f6aa6a7e77a1fd51756d7d25fec22bead0b50ce7bed4ede75a5fa6b21d1
WHEELS
