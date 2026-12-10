#!/bin/sh
set -u
ns=zone-isolation
passed=true
criteria=
separator=

record() {
  id=$1; ok=$2; message=$3
  [ "$ok" = true ] || passed=false
  criteria="${criteria}${separator}{\"id\":\"$id\",\"ok\":$ok,\"message\":\"$message\"}"
  separator=,
}

fault_spec=$(kubectl -n "$ns" get networkchaos west-zone-partition -o json 2>/dev/null | jq -er '
  select(any(.status.conditions[]?; .type == "AllInjected" and .status == "True")) |
  .spec | select(.action == "partition" and .direction == "both" and
    .selector.labelSelectors == {app:"report-store",zone:"west"} and
    .target.selector.labelSelectors == {app:"reports-api"}) | "yes"' 2>/dev/null || true)
record partition_active "$( [ "$fault_spec" = yes ] && echo true || echo false )" 'Chaos Mesh partition остаётся включённым с прежними селекторами'

west_blocked=$(kubectl -n "$ns" exec deploy/reports-api -- python -c 'import urllib.request
try:
 urllib.request.urlopen("http://report-store-west:8080/internal/report",timeout=1).read()
 print("reachable")
except Exception:
 print("blocked")' 2>/dev/null || true)
record west_path_isolated "$( [ "$west_blocked" = blocked ] && echo true || echo false )" 'живой запрос из API к западной реплике блокируется'

route=$(kubectl -n "$ns" get configmap report-route -o jsonpath='{.data.primary}' 2>/dev/null || true)
record route_east "$( [ "$route" = report-store-east ] && echo true || echo false )" 'новые запросы идут на доступную восточную реплику'

expected=$(kubectl -n "$ns" get configmap report-record -o json 2>/dev/null | jq -jr '.data["report.json"]' | sha256sum | awk '{print $1}')
stores_ok=true
for deployment in report-store-west report-store-east; do
  actual=$(kubectl -n "$ns" exec "deploy/$deployment" -- python -c 'import hashlib
print(hashlib.sha256(open("/data/report.json","rb").read()).hexdigest())' 2>/dev/null || true)
  [ -n "$expected" ] && [ "$actual" = "$expected" ] || stores_ok=false
done
api_hash=$(kubectl -n "$ns" exec deploy/reports-api -- python -c 'import hashlib,json,urllib.request
with urllib.request.urlopen("http://127.0.0.1:8080/reports/latest",timeout=4) as r: body=r.read()
doc=json.loads(body)
assert doc["report_id"] == "northstar-quarterly-204" and doc["revision"] == "7"
print(hashlib.sha256(body).hexdigest())' 2>/dev/null || true)
[ -n "$expected" ] && [ "$api_hash" = "$expected" ] || stores_ok=false
record report_content_preserved "$stores_ok" 'обе реплики и API возвращают исходное содержимое отчёта'

recent=$(kubectl -n "$ns" logs -l app=reports-api --timestamps --since=45s --tail=120 2>/dev/null | jq -R -s '
  split("\n") | map(try (split(" ") | .[1:] | join(" ") | fromjson) catch empty) |
  map(select(.event == "report_request")) | .[-8:] |
  {count:length, good:([.[] | select(.result == "served" and .route == "report-store-east" and .report_id == "northstar-quarterly-204" and .revision == "7")] | length)} |
  (.count >= 2 and .good >= 2)' 2>/dev/null || echo false)
record live_load_recovered "$( [ "$recent" = true ] && echo true || echo false )" 'последние реальные запросы под нагрузкой успешно выдают ожидаемый отчёт'

printf '{"passed":%s,"criteria":[%s]}\n' "$passed" "$criteria"
