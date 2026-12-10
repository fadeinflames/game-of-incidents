#!/bin/sh
# Read existing observations without generating requests through the affected DNS.
set -u
get_stats() {
  kubectl --request-timeout=3s -n "$1" exec "deploy/$2" -- curl -qfsS -m 2 "http://127.0.0.1:$3/stats" </dev/null 2>/dev/null |
    jq -ce 'select(type=="object")' 2>/dev/null || echo '{}'
}
shop=$(get_stats store shoppers 9090)
pager=$(get_stats outside pager 8080)
dns=$(kubectl --request-timeout=3s -n kube-system get pods -l k8s-app=kube-dns -o json 2>/dev/null |
  jq -ce '[.items[] | select(.metadata.deletionTimestamp==null) | .status.containerStatuses[]?] | select(length>0)' || echo '[]')
jq -cn --argjson shop "$shop" --argjson pager "$pager" --argjson pods "$dns" '
  def sample($name;$v): if ($v|type)=="number" then {metric:$name,value:$v} else empty end;
  $shop.shoppers_60s as $s | $pager.last_heartbeat_age_sec as $age |
  sample("store_shoppers_served_60s";$s.served),
  sample("store_shoppers_abandoned_60s";$s.gave_up),
  sample("store_shoppers_retrying";$shop.now.of_them_retrying),
  sample("pager_heartbeat_age_seconds";$age),
  (if $pager.heartbeats_received!=null then sample("pager_receiving";if $age!=null and $age<=40 then 1 else 0 end) else empty end),
  (if ($pods|length)>0 then
    sample("cluster_dns_restarts";[$pods[].restartCount]|add),
    sample("cluster_dns_ready";[$pods[]|select(.ready)]|length)
  else empty end),
  (if $s.served!=null and $s.gave_up!=null and $pager.heartbeats_received!=null then
    sample("wom_incident_healthy"; if $s.served>=35 and $s.served*100>=95*($s.served+$s.gave_up)
      and $age!=null and $age>=0 and $age<=40 then 1 else 0 end)
  else empty end)'
for svc in store/shoppers store/aggregator monitoring/alert-relay outside/pager; do
  kubectl --request-timeout=2s -n "${svc%/*}" logs "deploy/${svc#*/}" --timestamps --since=40s --tail=10 2>/dev/null |
    jq -Rc --arg source "${svc#*/}" 'select(length>0) | {source:$source,line:.[0:640]}'
done
