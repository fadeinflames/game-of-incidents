#!/bin/bash
# Install on a Proxmox node. Arguments come from its local root-owned systemd unit.
set -eu
app=${1:?application VMID}
builder=${2:?builder VMID}
name=${3:?builder name}
[[ $app =~ ^[1-9][0-9]+$ && $builder =~ ^[1-9][0-9]+$ && $app != "$builder" ]]
[[ $name =~ ^wom-builder-[a-z0-9-]+$ ]]
running() {
  local pid
  read -r pid < "/run/qemu-server/$1.pid" 2>/dev/null && kill -0 "$pid" 2>/dev/null
}
while true; do
  if [[ -e "/run/qemu-server/$builder.pid" ]] && running "$builder"; then sleep 2; continue; fi
  if [[ ! -e "/run/qemu-server/$app.pid" ]] || ! running "$app"; then sleep 10; continue; fi
  # The poll waits in the app VM. Avoid repeatedly starting qm while idle.
  if ! result=$(qm guest exec "$app" --timeout 75 -- /usr/local/libexec/wom-wait-for-builder); then
    sleep 10; continue
  fi
  if ! jq -e '.exited == 1 and .exitcode == 0' >/dev/null <<<"$result"; then sleep 1; continue; fi
  # Never take a name, VMID or command from the guest.
  qm config "$builder" | grep -Fxq "name: $name" || { echo "Worker VM identity mismatch" >&2; exit 1; }
  if [[ $(qm status "$builder") == 'status: stopped' ]]; then
    echo "Starting $name for VM $app"
    qm start "$builder"
    sleep 5
  fi
done
