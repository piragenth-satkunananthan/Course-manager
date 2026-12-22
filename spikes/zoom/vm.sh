#!/bin/bash
# #125: a temporary VM for the Zoom test (ZOOM_TEST_SIZE), in its own resource group, deleted straight after.
#   vm.sh create             register Microsoft.DevTestLab (auto-shutdown needs it), make the group (tagged
#                            purpose=zoom-test-125) and VM, auto-shutdown, SSH from this computer's IP only, run setup.sh
#   vm.sh ssh                shell on the VM
#   vm.sh tunnel             watch the recorder's desktop at https://localhost:3001 (keep it open; Ctrl-C closes it)
#   vm.sh myip               let SSH in from this computer's current public IP (after a network change)
#   vm.sh credits [minutes]  the VM's CPU credits per minute over the last [10] minutes (read only)
#   vm.sh fetch              copy the recordings, CSVs, states.log and screenshots to spikes/zoom/out/
#   vm.sh delete             delete the whole resource group, so nothing is left (only if it is tagged as above)
# Settings (env): ZOOM_TEST_SIZE (Standard_D2as_v4: not burstable; the Students subscription allows no D-v5 cores),
#   ZOOM_TEST_RG (cm-zoom-test), ZOOM_TEST_LOCATION (the production VM's region), NO_AUTOSHUTDOWN=1, SHUTDOWN_UTC (hhmm, default 4 h from now).
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
# Not RG: the production runbook has operators export RG=course-manager-rg.
RG=${ZOOM_TEST_RG:-cm-zoom-test} VM=cm-zoom-rec ADMIN=cmadmin TAG=zoom-test-125
out=$here/out key=$here/out/id_ed25519
ssh_opts=(-i "$key" -o UserKnownHostsFile="$out/known_hosts" -o StrictHostKeyChecking=accept-new)
# The production VM; read only, to put the test VM in the same region.
PROD_RG=course-manager-rg PROD_VM=course-manager-vm
[[ ${RG,,} != "${PROD_RG,,}" ]] || { echo "ZOOM_TEST_RG must not be the production group" >&2; exit 1; }

ip() { az vm show -d -g "$RG" -n "$VM" --query publicIps -o tsv; }
myip() { curl -fsS https://api.ipify.org; }
# Deletes the group only if create tagged it, so a mistyped name can't take another group with it.
drop() {
  [[ $(az group show -n "$RG" --query tags.purpose -o tsv 2>/dev/null) == "$TAG" ]] ||
    { echo "group $RG is missing or not tagged purpose=$TAG: not deleting it" >&2; exit 1; }
  az group delete -n "$RG" --yes
  echo "resource group $RG exists: $(az group exists -n "$RG")"
}

case ${1:-} in
create)
  # An existing group keeps its own resources and would get our tag, so only a new one is used.
  [[ $(az group exists -n "$RG") == false ]] || { echo "group $RG already exists: vm.sh delete it, or set ZOOM_TEST_RG" >&2; exit 1; }
  # ZOOM_TEST_LOCATION: auto-shutdown (DevTestLab) is not offered in indiasouthcentral, the production region; centralindia has it.
  size=${ZOOM_TEST_SIZE:-Standard_D2as_v4}
  loc=${ZOOM_TEST_LOCATION:-$(az vm show -g "$PROD_RG" -n "$PROD_VM" --query location -o tsv)}
  me=$(myip)
  shutdown=${SHUTDOWN_UTC:-$(date -u -d '+4 hours' +%H%M)}
  mkdir -p "$out"
  # A key for this VM only (no passphrase: it dies with the VM and lives in the git-ignored out/).
  [[ -f $key ]] || ssh-keygen -q -t ed25519 -N "" -C cm-zoom-test -f "$key"
  echo "$size in $loc: billed by the hour while running (D2as_v4 about \$0.09, D4as_v4 \$0.18), plus its disk for as long as it exists."
  # Auto-shutdown is a DevTestLab schedule; the provider was NotRegistered on this subscription.
  az provider register -n Microsoft.DevTestLab --wait
  az group create -n "$RG" -l "$loc" --tags purpose=$TAG -o none
  # From here on, a VM without its safety net is deleted with its group.
  az vm create -g "$RG" -n "$VM" -l "$loc" --image Ubuntu2404 --size "$size" \
    --admin-username "$ADMIN" --authentication-type ssh --ssh-key-values "$key.pub" \
    --public-ip-sku Standard --nsg-rule NONE -o none || { echo "VM create failed: deleting the group" >&2; drop; exit 1; }
  # Safety net only: auto-shutdown deallocates (stops the hourly cost) but keeps the group; delete still has to run.
  # NO_AUTOSHUTDOWN=1 where DevTestLab isn't offered (indiasouthcentral); the operator then times vm.sh delete themselves.
  if [[ ${NO_AUTOSHUTDOWN:-} == 1 ]]; then shutdown=none; echo "no auto-shutdown: run vm.sh delete yourself" >&2
  else az vm auto-shutdown -g "$RG" -n "$VM" --time "$shutdown" -o none ||
    { echo "auto-shutdown failed: deleting the group" >&2; drop; exit 1; }
  fi
  # The only inbound rule: SSH from this computer. Zoom and the desktop need no inbound ports.
  az network nsg rule create -g "$RG" --nsg-name "${VM}NSG" -n ssh-from-operator --priority 1000 \
    --source-address-prefixes "$me/32" --destination-port-ranges 22 --protocol Tcp --access Allow -o none
  echo "auto-shutdown at $shutdown UTC; SSH allowed from $me only"
  # 10 minutes is far past a normal first boot.
  for ((i = 0; ; i++)); do
    ssh "${ssh_opts[@]}" -o ConnectTimeout=5 "$ADMIN@$(ip)" true 2>/dev/null && break
    ((i < 120)) || { echo "no SSH after 10 min: try vm.sh myip; the VM runs until $shutdown UTC or vm.sh delete" >&2; exit 1; }
    sleep 5
  done
  scp "${ssh_opts[@]}" -q -r "$here/Dockerfile" "$here/zoomus.conf" "$here/50-zoom-settings" "$here"/*.sh "$ADMIN@$(ip):"
  ssh "${ssh_opts[@]}" "$ADMIN@$(ip)" 'mkdir -p kit && mv Dockerfile zoomus.conf 50-zoom-settings ./*.sh kit/ && bash kit/setup.sh'
  echo "ready. Next: vm.sh tunnel (in another terminal), then vm.sh ssh"
  ;;
ssh) exec ssh "${ssh_opts[@]}" "$ADMIN@$(ip)" ;;
tunnel)
  echo "open https://localhost:3001 (self-signed certificate)"
  exec ssh "${ssh_opts[@]}" -N -L 3001:127.0.0.1:3001 "$ADMIN@$(ip)"
  ;;
myip)
  me=$(myip)
  az network nsg rule update -g "$RG" --nsg-name "${VM}NSG" -n ssh-from-operator --source-address-prefixes "$me/32" -o none
  echo "SSH allowed from $me only"
  ;;
credits)
  az monitor metrics list --resource "$(az vm show -g "$RG" -n "$VM" --query id -o tsv)" \
    --metrics "CPU Credits Remaining" "CPU Credits Consumed" --offset "${2:-10}m" -o table
  ;;
fetch)
  mkdir -p "$out/rec"
  ssh "${ssh_opts[@]}" "$ADMIN@$(ip)" 'docker cp zoomrec:/config/rec -' | tar -x -C "$out"
  ls -la "$out/rec" "$out/rec/shots"
  ;;
delete)
  drop
  rm -f "$out/known_hosts" "$key" "$key.pub"
  ;;
*) sed -n '2,11p' "$0" | sed 's/^# \{0,1\}//'; exit 2 ;;
esac
