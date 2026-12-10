#!/bin/sh
set -eu
# Use the route the API actually used, including the propagation delay of projected files.
logs=$(kubectl -n zone-isolation logs -l app=reports-api --timestamps --since=70s --tail=100)
printf '%s\n' "$logs" | jq -Rsc '
  def served: .result == "served" and .report_id == "northstar-quarterly-204"
    and .revision == "7" and (.sha256 | strings | length == 64);
  [split("\n")[] | . as $raw | (split(" ")[1:] | join(" ") | fromjson?)
    | select(.event == "report_request") | {raw:$raw, sample:.}] as $rows |
  ($rows | map(.sample) | .[-10:]) as $recent |
  select(($recent|length)>0) |
  {metric:"wom_incident_healthy",value:(if ($recent|length)>=3 and
    all($recent[-3:][]; served and .route=="report-store-east") then 1 else 0 end)},
  {metric:"zone_report_requests_last_10",labels:{result:"served"},value:([$recent[]|select(served)]|length)},
  {metric:"zone_report_requests_last_10",labels:{result:"error"},value:([$recent[]|select(.result=="error")]|length)},
  {metric:"zone_report_route_east",value:(if $recent[-1].route=="report-store-east" then 1 elif $recent[-1].route=="report-store-west" then 0 else -1 end)},
  ($rows[-30:][] | {source:"reports-api",line:.raw})'
