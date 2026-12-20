#!/bin/bash
# Called by the hypervisor guest agent. Only a fixed integer exit code crosses the boundary.
set -eu
for i in {1..120}; do
  if [[ -f /run/wom-relay/demand ]] && ! flock -n -x /run/wom-relay/demand true; then
    exit 0
  fi
  sleep 0.5
done
exit 3
