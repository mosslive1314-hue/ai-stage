#!/usr/bin/env bash
set -euo pipefail
umask 077
release=$(cd -- "$(dirname -- "$0")" && pwd)
stageRoot=${AI_STAGE_NODE_ROOT:-/home/Developer/ai-stage}
bun="$stageRoot/tools/bun143/bun-linux-aarch64/bun"
export AI_STAGE_WEB_DATA="$stageRoot/webData/web"
export AI_STAGE_DATA="$stageRoot/webData/history"
export AI_STAGE_ROOT="$release"
export AI_STAGE_WORKSPACE_ROOTS="$AI_STAGE_WEB_DATA/multiTenant/workspaces"
export AI_STAGE_NODE_EXE="$stageRoot/tools/node24/node-v24.22.3-linux-arm64/bin/node"
export AI_STAGE_FILM_CLI="$release/server/renderFilm.mjs"
export PATH="$(dirname "$AI_STAGE_NODE_EXE"):$PATH"
export PLAYWRIGHT_BROWSERS_PATH="$stageRoot/tools/playwright1611"
export AI_STAGE_MODEL_HOST
AI_STAGE_MODEL_HOST=$(docker inspect --format '{{with index .NetworkSettings.Networks "ai-stage"}}{{.IPAddress}}{{end}}' ai-stage-sage-native)
mkdir -p "$AI_STAGE_WEB_DATA" "$AI_STAGE_DATA" "$stageRoot/logs/web"
for port in 15320 5311 10888; do
  if (echo >/dev/tcp/127.0.0.1/$port) 2>/dev/null; then echo "Refusing occupied private port $port" >&2; exit 1; fi
done
if test -f "$AI_STAGE_DATA/sageConnection.json" && (echo >/dev/tcp/127.0.0.1/15382) 2>/dev/null; then echo 'Refusing occupied Sage transport port 15382' >&2; exit 1; fi
children=()
stop() { trap - TERM INT EXIT; for pid in "${children[@]}"; do kill -TERM "$pid" 2>/dev/null || true; done; for pid in "${children[@]}"; do wait "$pid" 2>/dev/null || true; done; }
trap stop TERM INT EXIT
"$bun" "$release/server/modelBridge.js" >"$stageRoot/logs/web/model.log" 2>&1 & children+=("$!")
"$bun" "$release/server/history.js" >"$stageRoot/logs/web/history.log" 2>&1 & children+=("$!")
for attempt in {1..40}; do
  if test -f "$AI_STAGE_DATA/connection.json" && (echo >/dev/tcp/127.0.0.1/5311) 2>/dev/null; then break; fi
  sleep .25
done
if ! kill -0 "${children[1]}" 2>/dev/null || ! (echo >/dev/tcp/127.0.0.1/5311) 2>/dev/null; then echo "History service did not start" >&2; exit 1; fi
if test -f "$AI_STAGE_DATA/sageConnection.json"; then
 AI_STAGE_SAGE_HOST="$AI_STAGE_MODEL_HOST" python3 "$release/bridges/nodeBridge.py" >"$stageRoot/logs/web/nodeBridge.log" 2>&1 & children+=("$!")
fi
"$bun" "$release/server/startWeb.js" >"$stageRoot/logs/web/web.log" 2>&1 & children+=("$!")
wait -n "${children[@]}"
exit 1
