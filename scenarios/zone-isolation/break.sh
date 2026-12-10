#!/bin/sh
# Create the fault only after the clean route and immutable report are verified.
set -eu
ns=zone-isolation
deadline=$(( $(date +%s) + 70 ))

kubectl get crd networkchaos.chaos-mesh.org >/dev/null 2>&1 || {
  echo 'break: Chaos Mesh NetworkChaos CRD is unavailable' >&2; exit 1;
}
kubectl -n "$ns" get networkchaos west-zone-partition >/dev/null 2>&1 && {
  echo 'break: west-zone-partition already exists; refusing to replace it' >&2; exit 1;
}

echo 'break: checking clean report path before creating NetworkChaos'
kubectl -n "$ns" exec deploy/reports-api -- python -c 'import hashlib,json,urllib.request
with urllib.request.urlopen("http://127.0.0.1:8080/reports/latest",timeout=3) as r: body=r.read()
doc=json.loads(body)
assert doc["report_id"] == "northstar-quarterly-204" and doc["revision"] == "7"
print(hashlib.sha256(body).hexdigest())' >/dev/null

kubectl apply -f - >/dev/null <<'YAML'
apiVersion: chaos-mesh.org/v1alpha1
kind: NetworkChaos
metadata:
  name: west-zone-partition
  namespace: zone-isolation
spec:
  action: partition
  mode: all
  selector:
    namespaces: [zone-isolation]
    labelSelectors:
      app: report-store
      zone: west
  direction: both
  target:
    mode: all
    selector:
      namespaces: [zone-isolation]
      labelSelectors:
        app: reports-api
YAML

injected_at=
while [ "$(date +%s)" -lt "$deadline" ]; do
  injected=$(kubectl -n "$ns" get networkchaos west-zone-partition -o json 2>/dev/null | jq -r '[.status.conditions[]? | select(.type == "AllInjected" and .status == "True")] | length > 0' 2>/dev/null || echo false)
  if [ "$injected" = true ]; then
    [ -n "$injected_at" ] || injected_at=$(date -u +%Y-%m-%dT%H:%M:%SZ)
    if kubectl -n "$ns" logs -l app=reports-api --timestamps --since-time="$injected_at" --tail=80 2>/dev/null | grep -q '"result":"error","route":"report-store-west"'; then
      echo 'break: done (post-AllInjected background report requests fail across the west-zone partition)'
      exit 0
    fi
  fi
  sleep 2
done
echo 'break: FAILED (AllInjected or a post-injection west-zone request failure was not observed)' >&2
exit 1
