#!/bin/bash
# SSH forced command on the worker, only two literal operations are accepted.
set -eu
exec 8>>/run/wom-active/streams
flock -s -w 4 8
touch /run/wom-active/last
case ${SSH_ORIGINAL_COMMAND:-} in
  ready) test -S /run/wom-kit/buildkitd.sock ;;
  stream)
    trap 'touch /run/wom-active/last' EXIT
    timeout 15m socat STDIO UNIX-CONNECT:/run/wom-kit/buildkitd.sock
    ;;
  *) exit 2 ;;
esac
