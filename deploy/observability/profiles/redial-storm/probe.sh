#!/bin/sh
# Read-only, bounded sampling of the redial-storm Linux lab. stdout is NDJSON only.
set -u
PATH=/usr/sbin:/usr/bin:/sbin:/bin
export PATH

QUEUE=127.0.30.11
STORE=127.0.30.12
GATEWAY_QUEUE=127.0.20.11
GATEWAY_STORE=127.0.20.12
WINDOW=4

emit_metric() {
  printf '{"metric":"%s","labels":{"component":"%s"},"value":%s}\n' "$1" "$2" "$3"
}

emit_log() {
  stamp=$(date -u +%Y-%m-%dT%H:%M:%SZ 2>/dev/null || true)
  [ -n "$stamp" ] || stamp=1970-01-01T00:00:00Z
  # Messages are fixed templates. Never forward service logs, addresses, environment or config contents.
  printf '{"source":"%s","line":"%s %s"}\n' "$1" "$stamp" "$2"
}

number_or_zero() {
  case "$1" in
    ''|*[!0-9]*) printf '0' ;;
    *) printf '%s' "$1" ;;
  esac
}

redis_get() {
  timeout 1 redis-cli --raw -h "$1" -p 6379 GET "$2" </dev/null 2>/dev/null | head -n 1
}

redis_len() {
  timeout 1 redis-cli --raw -h "$QUEUE" -p 6379 LLEN jobs:pending </dev/null 2>/dev/null | head -n 1
}

runner_snapshot() {
  timeout 1 redis-cli --raw -h "$QUEUE" -p 6379 CLIENT LIST </dev/null 2>/dev/null |
    awk '{ id=""; name=""; for (i=1; i<=NF; i++) { if ($i ~ /^id=/) { id=substr($i,4) } else if ($i ~ /^name=/) { name=substr($i,6) } } if (name ~ /^runner-[1-8]\/[0-7]$/ && id ~ /^[0-9]+$/) print name "=" id }' |
    LC_ALL=C sort
}

gateway_accepted() {
  printf 'show stat\n' | timeout 1 socat -t 0.5 stdio /run/haproxy/admin.sock 2>/dev/null |
    awk -F, '$1 == "seg-a" && $2 == "FRONTEND" { print $8; exit }'
}

listen_counter() {
  # Read the kernel's paired TcpExt header/value rows; no nstat output or host details are forwarded.
  awk -v wanted="$1" '
    $1 == "TcpExt:" && !header { for (i=2; i<=NF; i++) if ($i == wanted) column=i; header=1; next }
    $1 == "TcpExt:" && header && column { print $(column); exit }
  ' /proc/net/netstat 2>/dev/null
}

config_ok=0
if grep -Eq '^[[:space:]]*rate-limit sessions 16$' /etc/haproxy/haproxy.cfg 2>/dev/null &&
   grep -Eq '^[[:space:]]*backlog 64$' /etc/haproxy/haproxy.cfg 2>/dev/null &&
   grep -qx 'queue_host = 127.0.20.11' /etc/runner/runner.conf 2>/dev/null &&
   grep -qx 'queue_port = 6380' /etc/runner/runner.conf 2>/dev/null &&
   grep -qx 'slots = 8' /etc/runner/runner.conf 2>/dev/null &&
   grep -qx 'store_host = 127.0.20.12' /etc/notifier/notifier.conf 2>/dev/null &&
   grep -qx 'store_port = 6380' /etc/notifier/notifier.conf 2>/dev/null; then
  config_ok=1
fi

snapshot_before=$(runner_snapshot)
accepted_before=$(number_or_zero "$(gateway_accepted)")
done_before=$(number_or_zero "$(redis_get "$QUEUE" jobs:done)")
enqueued_before=$(number_or_zero "$(redis_get "$QUEUE" jobs:enqueued)")
sent_before=$(number_or_zero "$(redis_get "$STORE" notify:sent)")
drops_before=$(number_or_zero "$(listen_counter TcpExtListenDrops)")
pending=$(number_or_zero "$(redis_len)")

sleep "$WINDOW"

snapshot_after=$(runner_snapshot)
accepted_after=$(number_or_zero "$(gateway_accepted)")
done_after=$(number_or_zero "$(redis_get "$QUEUE" jobs:done)")
enqueued_after=$(number_or_zero "$(redis_get "$QUEUE" jobs:enqueued)")
sent_after=$(number_or_zero "$(redis_get "$STORE" notify:sent)")
drops_after=$(number_or_zero "$(listen_counter TcpExtListenDrops)")
pending=$(number_or_zero "$(redis_len)")

pool_count=$(printf '%s\n' "$snapshot_after" | awk 'NF { n++ } END { print n+0 }')
stable=0
[ "$pool_count" -eq 64 ] && [ "$snapshot_before" = "$snapshot_after" ] && stable=1

gateway_ok=0
gateway_reply=$(timeout 1 redis-cli --raw -h "$GATEWAY_QUEUE" -p 6380 PING </dev/null 2>/dev/null | head -n 1)
[ "$gateway_reply" = PONG ] && gateway_ok=1
queue_ok=0
queue_reply=$(timeout 1 redis-cli --raw -h "$QUEUE" -p 6379 PING </dev/null 2>/dev/null | head -n 1)
[ "$queue_reply" = PONG ] && queue_ok=1
store_ok=0
store_reply=$(timeout 1 redis-cli --raw -h "$STORE" -p 6379 PING </dev/null 2>/dev/null | head -n 1)
[ "$store_reply" = PONG ] && store_ok=1

done_delta=$((done_after - done_before))
enqueued_delta=$((enqueued_after - enqueued_before))
sent_delta=$((sent_after - sent_before))
accepted_delta=$((accepted_after - accepted_before))
drops_delta=$((drops_after - drops_before))
[ "$done_delta" -ge 0 ] || done_delta=0
[ "$enqueued_delta" -ge 0 ] || enqueued_delta=0
[ "$sent_delta" -ge 0 ] || sent_delta=0
[ "$accepted_delta" -ge 0 ] || accepted_delta=0
[ "$drops_delta" -ge 0 ] || drops_delta=0
done_rate=$((done_delta / WINDOW))
enqueue_rate=$((enqueued_delta / WINDOW))
sent_rate=$((sent_delta / WINDOW))
accept_rate=$((accepted_delta / WINDOW))
queue_growth=$((enqueue_rate - done_rate))

healthy=0
if [ "$stable" -eq 1 ] && [ "$gateway_ok" -eq 1 ] && [ "$queue_ok" -eq 1 ] && [ "$store_ok" -eq 1 ] &&
   [ "$config_ok" -eq 1 ] && [ "$sent_delta" -ge "$WINDOW" ] && [ "$done_delta" -ge $((10 * WINDOW)) ] &&
   { [ "$pending" -le 400 ] || [ "$done_delta" -gt "$enqueued_delta" ]; }; then
  healthy=1
fi

emit_metric wom_incident_healthy incident "$healthy"
emit_metric wom_redial_runner_connections runner "$pool_count"
emit_metric wom_redial_runner_connections_stable runner "$stable"
emit_metric wom_redial_gateway_reachable gateway "$gateway_ok"
emit_metric wom_redial_gateway_policy_intact gateway "$config_ok"
emit_metric wom_redial_gateway_accepted_total gateway "$accepted_after"
emit_metric wom_redial_gateway_accept_rate gateway "$accept_rate"
emit_metric wom_redial_gateway_rate_limit gateway 16
emit_metric wom_redial_gateway_backlog_limit gateway 64
emit_metric wom_redial_listener_drops_total gateway "$drops_after"
emit_metric wom_redial_listener_drop_rate gateway "$((drops_delta / WINDOW))"
emit_metric wom_redial_queue_reachable queue "$queue_ok"
emit_metric wom_redial_queue_pending queue "$pending"
emit_metric wom_redial_queue_enqueued_total queue "$enqueued_after"
emit_metric wom_redial_job_enqueue_rate queue "$enqueue_rate"
emit_metric wom_redial_jobs_done_total queue "$done_after"
emit_metric wom_redial_job_completion_rate queue "$done_rate"
emit_metric wom_redial_queue_net_growth_rate queue "$queue_growth"
emit_metric wom_redial_store_reachable notifier "$store_ok"
emit_metric wom_redial_notifier_sent_total notifier "$sent_after"
emit_metric wom_redial_notifier_send_rate notifier "$sent_rate"

if [ "$stable" -ne 1 ]; then
  emit_log runner "runner connection pool is incomplete or changed during the sample"
fi
if [ "$gateway_ok" -ne 1 ]; then
  emit_log gateway "a new queue request through the gateway did not receive a reply"
fi
if [ "$drops_delta" -gt 0 ]; then
  emit_log gateway "kernel listener drops increased during the sample"
fi
if [ "$sent_delta" -eq 0 ]; then
  emit_log notifier "notification delivery counter did not advance during the sample"
fi
if [ "$healthy" -eq 1 ]; then
  emit_log incident "service checks remained healthy and work continued during the sample"
fi
