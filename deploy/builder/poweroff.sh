#!/bin/bash
# A worker with no client also shuts down if the application dies during boot.
set -eu
exec 8>>/run/wom-active/streams
while sleep 5; do
  if flock -xn 8; then
    now=$(date +%s)
    if [[ -e /run/wom-active/last ]]; then
      last=$(stat -c %Y /run/wom-active/last)
      if (( now-last >= 45 )); then break; fi
    elif (( ${SECONDS} >= 150 )); then break
    fi
    flock -u 8
  fi
done
echo 'No active BuildKit clients, powering down'
systemctl poweroff
