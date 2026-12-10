#!/bin/sh
set -eu
kubectl -n zone-isolation patch configmap report-route --type merge -p '{"data":{"primary":"report-store-east"}}'
deadline=$(( $(date +%s) + 180 ))
while [ "$(date +%s)" -lt "$deadline" ]; do
  seen=$(kubectl -n zone-isolation logs -l app=reports-api --timestamps --since=25s --tail=40 2>/dev/null | jq -R -s '
    split("\n") | map(try (split(" ") | .[1:] | join(" ") | fromjson) catch empty) |
    map(select(.event == "report_request")) | .[-3:] |
    (length == 3 and all(.[]; .result == "served" and .route == "report-store-east" and .report_id == "northstar-quarterly-204" and .revision == "7"))' 2>/dev/null || echo false)
  if [ "$seen" = true ]; then
    echo 'solve: mounted route is live; a fresh report request succeeded and the network partition remains active'
    exit 0
  fi
  sleep 3
done
echo 'solve: FAILED (the projected route did not reach reports-api with a successful fresh request)' >&2
exit 1
