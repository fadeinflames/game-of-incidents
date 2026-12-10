#!/bin/sh
# Use the same Docker daemon as the orchestrator, after building wom-tools:dev.
set -eu
cd "$(dirname "$0")"
docker image inspect wom-tools:dev >/dev/null
for image in grafana/grafana:13.4.0 grafana/loki:3.7.11 victoriametrics/victoria-metrics:v1.158.0 \
  cr.chaos-mesh.dev/chaos-mesh/chaos-mesh:v2.8.9 cr.chaos-mesh.dev/chaos-mesh/chaos-daemon:v2.8.9 \
  python:3.12-alpine; do
  docker image inspect "$image" >/dev/null 2>&1 || docker pull "$image"
done
docker build -t wom-obs-chaos-runner:2.8.9 ./chaos-runner
