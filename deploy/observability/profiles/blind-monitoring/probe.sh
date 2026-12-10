#!/bin/sh
# Keep stdout machine-readable: every line is a bounded NDJSON sample.
set +x

labels='"cluster":"prod-ru-1","scenario":"blind-monitoring"'
metric() {
  printf '{"metric":"%s","labels":{%s},"value":%s}\n' "$1" "$labels" "$2"
}
logline() {
  printf '{"source":"%s","line":"%s"}\n' "$1" "$2"
}

# The gateway exposes counters and the age of its last accepted remote_write batch.
gateway=$(kubectl -n monitoring exec deploy/metrics-gateway -- python3 -c \
  'import json,urllib.request; print(json.dumps(json.load(urllib.request.urlopen("http://127.0.0.1:9090/status",timeout=3))))' 2>/dev/null || true)
age=$(printf '%s' "$gateway" | jq -r 'if (.last_write_age_s | type) == "number" then .last_write_age_s else -1 end' 2>/dev/null)
writes=$(printf '%s' "$gateway" | jq -r 'if (.writes | type) == "number" then .writes else 0 end' 2>/dev/null)
tls_errors=$(printf '%s' "$gateway" | jq -r 'if (.tls_handshake_errors | type) == "number" then .tls_handshake_errors else 0 end' 2>/dev/null)
gateway_ca=$(printf '%s' "$gateway" | jq -r 'try (.ca_active | tonumber) catch -1' 2>/dev/null)
[ -n "$age" ] || age=-1
[ -n "$writes" ] || writes=0
[ -n "$tls_errors" ] || tls_errors=0
[ -n "$gateway_ca" ] || gateway_ca=-1

# Compare certificate bytes in memory only. Never print or log either the Secret or the CA bundle.
want_ca=$(kubectl -n monitoring exec deploy/metrics-gateway -- cat /certs/ca2/ca.crt 2>/dev/null | tr -d '\r' | sed '/^$/d')
have_ca=$(kubectl -n monitoring get secret remote-write-ca -o jsonpath='{.data.ca\.crt}' 2>/dev/null | base64 -d 2>/dev/null | tr -d '\r' | sed '/^$/d')
trust_current=0
if [ -n "$want_ca" ]; then
  case "$have_ca" in *"$want_ca"*) trust_current=1 ;; esac
fi
unset want_ca have_ca

# Match the grader's TLS invariant across the stored, mounted, and active Prometheus configurations.
config_map=$(kubectl -n monitoring get configmap prometheus-config -o jsonpath='{.data.prometheus\.yml}' 2>/dev/null || true)
config_file=$(kubectl -n monitoring exec deploy/prometheus -- cat /etc/prometheus/prometheus.yml 2>/dev/null || true)
config_live=$(kubectl -n monitoring exec deploy/prometheus -- wget -qO- http://127.0.0.1:9090/api/v1/status/config 2>/dev/null || true)
tls_verified=0
insecure_pattern="insecure_skip_verify[[:space:]]*:[[:space:]]*[\"']?(true|yes|on|y)([^[:alnum:]_]|$)"
if [ -n "$config_map" ] && [ -n "$config_file" ] && [ -n "$config_live" ] \
  && ! printf '%s\n%s\n%s\n' "$config_map" "$config_file" "$config_live" \
    | grep -v '^[[:space:]]*#' \
    | grep -Eiq "$insecure_pattern"; then
  tls_verified=1
fi

prom_ready=$(kubectl -n monitoring get deploy prometheus -o jsonpath='{.status.readyReplicas}' 2>/dev/null)
checkout_ready=$(kubectl -n shop get deploy checkout -o jsonpath='{.status.readyReplicas}' 2>/dev/null)
case "$prom_ready" in ''|*[!0-9]*) prom_ready=0 ;; esac
case "$checkout_ready" in ''|*[!0-9]*) checkout_ready=0 ;; esac

flow_recent=0
if [ "$age" -ge 0 ] 2>/dev/null && [ "$age" -le 60 ] 2>/dev/null; then flow_recent=1; fi
healthy=0
if [ "$flow_recent" -eq 1 ] && [ "$tls_verified" -eq 1 ] && [ "$trust_current" -eq 1 ] \
  && [ "$gateway_ca" -eq 2 ] 2>/dev/null && [ "$prom_ready" -eq 1 ] && [ "$checkout_ready" -eq 2 ]; then
  healthy=1
fi

metric wom_blind_monitoring_gateway_last_write_age_seconds "$age"
metric wom_blind_monitoring_gateway_writes_total "$writes"
metric wom_blind_monitoring_gateway_tls_handshake_errors_total "$tls_errors"
metric wom_blind_monitoring_gateway_ca_active "$gateway_ca"
metric wom_blind_monitoring_trust_store_has_current_ca "$trust_current"
metric wom_blind_monitoring_tls_verified "$tls_verified"
metric wom_blind_monitoring_prometheus_ready_replicas "$prom_ready"
metric wom_blind_monitoring_checkout_ready_replicas "$checkout_ready"
metric wom_incident_healthy "$healthy"

# Emit only fixed, sanitized summaries. Certificate contents and unfiltered application logs stay out of Loki.
if [ "$flow_recent" -eq 1 ]; then
  logline metrics-gateway "central gateway accepted a sample within the last minute"
else
  logline metrics-gateway "no recent sample is confirmed by the central gateway"
fi
if [ "$tls_errors" -gt 0 ] 2>/dev/null; then
  logline metrics-gateway "TLS handshake failures observed: $tls_errors (peer details omitted)"
fi
