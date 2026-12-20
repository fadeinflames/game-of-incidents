#!/usr/bin/env bash
set -Eeuo pipefail

usage() {
  echo "Usage: $0 <postgres-service-container-id>" >&2
  exit 2
}

[[ $# -eq 1 && -n $1 ]] || usage
pg_container=$1
command -v docker >/dev/null || { echo "docker is required" >&2; exit 1; }
docker inspect "$pg_container" >/dev/null 2>&1 || {
  echo "PostgreSQL service container not found: $pg_container" >&2
  exit 1
}

run_tag="${GITHUB_RUN_ID:-local}_$$_${RANDOM}"
run_tag=${run_tag//[^a-zA-Z0-9_]/_}
restore_db="wom_restore_${run_tag}"
created_db=0
web_pid=""
caddy_name="wom-ci-caddy-${run_tag}"
caddy_started=0
tmpdir=$(mktemp -d)

cleanup() {
  local status=$?
  if [[ -n $web_pid ]]; then
    kill "$web_pid" 2>/dev/null || true
    wait "$web_pid" 2>/dev/null || true
  fi
  if (( caddy_started )); then docker rm -f "$caddy_name" >/dev/null 2>&1 || true; fi
  if (( created_db )); then
    docker exec "$pg_container" dropdb -U postgres --if-exists "$restore_db" >/dev/null 2>&1 || true
  fi
  rm -rf "$tmpdir"
  exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

echo "Checking PostgreSQL service container and source database..."
docker exec "$pg_container" pg_isready -U postgres -d wom_test >/dev/null
counts() {
  docker exec "$pg_container" psql -X -A -t -F '|' -v ON_ERROR_STOP=1 -U postgres -d "$1" -c '
    SELECT
      (SELECT count(*) FROM "ScenarioMaterial"),
      (SELECT count(*) FROM "TrainingSession" t JOIN "ScenarioMaterial" m ON m."id" = t."materialId"),
      (SELECT count(*) FROM "TrainingSession" WHERE "id" = $$smoke-legacy-history$$ AND "materialId" IS NULL),
      (SELECT count(*) FROM "TrainingSession" WHERE "materialId" IS NULL),
      (SELECT count(*) FROM "TrainingSession");
  ' | tr -d '\r'
}
source_counts=$(counts wom_test)
IFS='|' read -r material_count linked_count smoke_legacy_count legacy_count session_count <<<"$source_counts"
for count in "$material_count" "$linked_count" "$smoke_legacy_count" "$legacy_count" "$session_count"; do
  [[ $count =~ ^[0-9]+$ ]] || { echo "Could not read source database counts: $source_counts" >&2; exit 1; }
done
(( material_count > 0 )) || { echo 'No ScenarioMaterial rows found in wom_test' >&2; exit 1; }
(( linked_count > 0 )) || { echo 'No TrainingSession linked to ScenarioMaterial found in wom_test' >&2; exit 1; }
(( smoke_legacy_count == 1 )) || { echo 'Expected smoke-legacy-history as an unversioned legacy attempt in wom_test' >&2; exit 1; }
(( legacy_count > 0 )) || { echo 'No legacy TrainingSession with NULL materialId found in wom_test' >&2; exit 1; }
(( session_count == linked_count + legacy_count )) || {
  echo "Unexpected TrainingSession material distribution: total=$session_count linked=$linked_count legacy=$legacy_count" >&2
  exit 1
}
echo "Source counts: materials=$material_count linked_attempts=$linked_count smoke_legacy=$smoke_legacy_count legacy_attempts=$legacy_count sessions=$session_count"

# The destination is newly created in this service container. Never overwrite or drop a pre-existing database.
docker exec "$pg_container" createdb -U postgres "$restore_db"
created_db=1
docker exec "$pg_container" pg_dump -U postgres --no-owner -d wom_test \
  | gzip -c \
  | gunzip -c \
  | docker exec -i "$pg_container" psql -X -v ON_ERROR_STOP=1 -U postgres -d "$restore_db" >/dev/null
restored_counts=$(counts "$restore_db")
[[ $restored_counts == "$source_counts" ]] || {
  echo "Restored database counts differ: source=[$source_counts] restored=[$restored_counts]" >&2
  exit 1
}
echo "Restore counts match: $restored_counts"

echo "Validating deploy/Caddyfile with caddy:2-alpine..."
docker run --rm \
  -e WOM_DOMAIN=127.0.0.1 \
  -e WOM_TRUSTED_PROXY=10.0.0.0/8 \
  -v "$PWD/deploy/Caddyfile:/etc/caddy/Caddyfile:ro" \
  caddy:2-alpine caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile

standalone="apps/web/.next/standalone/apps/web/server.js"
if [[ -f $standalone ]]; then
  echo "Starting standalone web and checking HTTPS through Caddy..."
  web_log="$tmpdir/web.log"
  env NODE_ENV=production HOSTNAME=127.0.0.1 PORT=3000 \
    DATABASE_URL="${DATABASE_URL:-postgresql://postgres:ci@127.0.0.1:5432/wom_test}" \
    node "$standalone" >"$web_log" 2>&1 &
  web_pid=$!

  for _ in {1..60}; do
    if curl --silent --fail http://127.0.0.1:3000/login >/dev/null 2>&1; then break; fi
    if ! kill -0 "$web_pid" 2>/dev/null; then
      echo "Standalone web exited before becoming ready:" >&2
      cat "$web_log" >&2
      exit 1
    fi
    sleep 1
  done
  curl --silent --fail http://127.0.0.1:3000/login >/dev/null || {
    echo "Standalone web did not become ready:" >&2
    cat "$web_log" >&2
    exit 1
  }

  docker run --detach --network host --add-host web:127.0.0.1 --name "$caddy_name" \
    -e WOM_DOMAIN=127.0.0.1 \
    -e WOM_TRUSTED_PROXY=10.0.0.0/8 \
    -v "$PWD/deploy/Caddyfile:/etc/caddy/Caddyfile:ro" \
    caddy:2-alpine caddy run --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null
  caddy_started=1

  https_ready=0
  for _ in {1..60}; do
    if curl --silent --show-error --insecure --fail --connect-timeout 2 \
      -D "$tmpdir/headers" -o "$tmpdir/login.html" https://127.0.0.1/login 2>/dev/null; then
      https_ready=1
      break
    fi
    if [[ $(docker inspect -f '{{.State.Running}}' "$caddy_name" 2>/dev/null || true) != true ]]; then
      echo "Caddy exited before serving HTTPS:" >&2
      docker logs "$caddy_name" >&2 || true
      exit 1
    fi
    sleep 1
  done
  (( https_ready )) || {
    echo "HTTPS request through Caddy failed:" >&2
    docker logs "$caddy_name" >&2 || true
    exit 1
  }
  grep -Eiq '^HTTP/.* 200' "$tmpdir/headers" || {
    echo 'Caddy did not return HTTP 200 for /login' >&2
    cat "$tmpdir/headers" >&2
    exit 1
  }
  grep -Eiq '^content-security-policy:.*nonce-[A-Za-z0-9+/_=-]+' "$tmpdir/headers" || {
    echo 'HTTPS response did not contain the nonce-based Content-Security-Policy header' >&2
    cat "$tmpdir/headers" >&2
    exit 1
  }
  nonce=$(sed -nE 's/.*nonce-([A-Za-z0-9+/_=-]+).*/\1/p' "$tmpdir/headers" | head -n 1)
  [[ -n $nonce ]] && grep -Fq "nonce=\"$nonce\"" "$tmpdir/login.html" || {
    echo 'The /login HTML did not use the nonce declared by its Content-Security-Policy header' >&2
    exit 1
  }
  echo "HTTPS /login returned 200 with a nonce-based Content-Security-Policy header."
else
  echo "Standalone output not found ($standalone)" >&2
  exit 1
fi
