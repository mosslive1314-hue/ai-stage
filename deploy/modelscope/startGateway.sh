#!/usr/bin/env bash
set -euo pipefail
umask 077
: "${AI_STAGE_SSH_HOST:?Set the DGX SSH hostname}"
: "${AI_STAGE_SSH_PORT:?Set the DGX SSH port}"
: "${AI_STAGE_SSH_USER:?Set the dedicated forwarding identity}"
: "${AI_STAGE_SSH_KEY_B64:?Set a dedicated private key in Studio secrets}"
: "${AI_STAGE_SSH_KNOWN_HOSTS:?Set the previously verified SSH host key}"
: "${AI_STAGE_PUBLIC_HOST:?Set the Studio application hostname}"
[[ "$AI_STAGE_PUBLIC_HOST" =~ ^[A-Za-z0-9][A-Za-z0-9.-]*$ ]] || exit 2
[[ "$AI_STAGE_SSH_HOST" =~ ^[A-Za-z0-9.-]+$ && "$AI_STAGE_SSH_USER" =~ ^[A-Za-z_][A-Za-z0-9_-]*$ ]] || exit 2
[[ "$AI_STAGE_SSH_PORT" =~ ^[0-9]{1,5}$ ]] && (( AI_STAGE_SSH_PORT > 0 && AI_STAGE_SSH_PORT < 65536 )) || exit 2
secrets=$(mktemp -d /tmp/aiStageSsh.XXXXXX)
printf '%s' "$AI_STAGE_SSH_KEY_B64" | base64 -d > "$secrets/key"
printf '%s\n' "$AI_STAGE_SSH_KNOWN_HOSTS" > "$secrets/knownHosts"
unset AI_STAGE_SSH_KEY_B64 AI_STAGE_SSH_KNOWN_HOSTS
ssh-keygen -P '' -y -f "$secrets/key" > /dev/null
mkdir -p /tmp/aiStageClient /tmp/aiStageProxy
export AI_STAGE_PUBLIC_HOST
envsubst '${AI_STAGE_PUBLIC_HOST}' < /app/nginx.conf > /tmp/aiStageNginx.conf
nginx -e /dev/stderr -t -c /tmp/aiStageNginx.conf
children=()
stop() { trap - EXIT TERM INT; for child in "${children[@]}"; do kill "$child" 2>/dev/null || true; done; wait || true; }
trap stop EXIT TERM INT
(
    trap 'test -z "${sshPid:-}" || kill "$sshPid" 2>/dev/null; exit' TERM INT
    while true; do
        ssh -NT -p "$AI_STAGE_SSH_PORT" -i "$secrets/key" \
            -o BatchMode=yes -o PasswordAuthentication=no -o KbdInteractiveAuthentication=no \
            -o IdentitiesOnly=yes -o StrictHostKeyChecking=yes \
            -o "UserKnownHostsFile=$secrets/knownHosts" -o GlobalKnownHostsFile=/dev/null \
            -o ConnectTimeout=15 -o ExitOnForwardFailure=yes \
            -o ServerAliveInterval=15 -o ServerAliveCountMax=3 \
            -L 127.0.0.1:18088:127.0.0.1:10888 "$AI_STAGE_SSH_USER@$AI_STAGE_SSH_HOST" &
        sshPid=$!
        wait "$sshPid" || true
        sleep 3
    done
) &
children+=("$!")
nginx -e /dev/stderr -c /tmp/aiStageNginx.conf -g 'daemon off;' &
children+=("$!")
wait -n "${children[@]}"
