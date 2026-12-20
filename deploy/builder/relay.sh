#!/bin/bash
# One process per BuildKit stream. FD 0 is a Unix connection, not a local terminal.
set -eu
exec 8>>/run/wom-relay/demand
flock -s 8
ssh_args=(-T -F /dev/null -o BatchMode=yes -o IdentitiesOnly=yes -o StrictHostKeyChecking=yes
  -o UserKnownHostsFile=/var/lib/wom-relay/known_hosts -o ConnectTimeout=3
  -o ServerAliveInterval=10 -o ServerAliveCountMax=3 -i /var/lib/wom-relay/id_ed25519)
end=$((SECONDS+95))
while (( SECONDS < end )); do
  # SSH must not read any RPC bytes during the readiness check.
  if timeout 6 ssh "${ssh_args[@]}" -n "bkrelay@$WORKER_IP" ready >/dev/null 2>&1; then
    exec ssh "${ssh_args[@]}" "bkrelay@$WORKER_IP" stream
  fi
  # Exit quickly if the build client was cancelled while the VM booted.
  python3 -c 'import select,sys; p=select.poll(); p.register(0,select.POLLHUP|select.POLLRDHUP); sys.exit(bool(p.poll(800)))' || exit 1
done
echo 'BuildKit worker did not answer before the launch deadline' >&2
exit 1
