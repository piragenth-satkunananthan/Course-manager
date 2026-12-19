#!/bin/bash
# #125: a temporary Standard_B2s VM for the Zoom test, in its own resource group, deleted straight after.
#   vm.sh create   make the group and VM (SSH from this computer's public IP only), auto-shutdown, run setup.sh
#   vm.sh ssh      shell on the VM
#   vm.sh tunnel   watch the recorder's desktop at https://localhost:3001 (keep it open; Ctrl-C closes it)
#   vm.sh fetch    copy the recordings, CSVs, states.log and screenshots to spikes/zoom/out/
#   vm.sh delete   delete the whole resource group, so nothing is left
# Settings (env): RG (cm-zoom-test), SHUTDOWN_UTC (hhmm, default 4 h from now).
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
RG=${RG:-cm-zoom-test} VM=cm-zoom-rec ADMIN=cmadmin
out=$here/out key=$here/out/id_ed25519
ssh_opts=(-i "$key" -o UserKnownHostsFile="$out/known_hosts" -o StrictHostKeyChecking=accept-new)
# The production VM; read only, to put the test VM in the same region.
PROD_RG=course-manager-rg PROD_VM=course-manager-vm
[[ ${RG,,} != "${PROD_RG,,}" ]] || { echo "RG must not be the production group" >&2; exit 1; }

ip() { az vm show -d -g "$RG" -n "$VM" --query publicIps -o tsv; }

case ${1:-} in
create)
  loc=$(az vm show -g "$PROD_RG" -n "$PROD_VM" --query location -o tsv)
  me=$(curl -fsS https://api.ipify.org)
  shutdown=${SHUTDOWN_UTC:-$(date -u -d '+4 hours' +%H%M)}
  mkdir -p "$out"
  # A key for this VM only (no passphrase: it dies with the VM and lives in the git-ignored out/).
  [[ -f $key ]] || ssh-keygen -q -t ed25519 -N "" -C cm-zoom-test -f "$key"
  echo "Standard_B2s in $loc: about \$0.05/hour while running (#124), plus its disk for as long as it exists."
  az group create -n "$RG" -l "$loc" --tags purpose=zoom-test-125 -o none
  az vm create -g "$RG" -n "$VM" -l "$loc" --image Ubuntu2404 --size Standard_B2s \
    --admin-username "$ADMIN" --authentication-type ssh --ssh-key-values "$key.pub" \
    --public-ip-sku Standard --nsg-rule NONE -o none
  # The only inbound rule: SSH from this computer. Zoom and the desktop need no inbound ports.
  az network nsg rule create -g "$RG" --nsg-name "${VM}NSG" -n ssh-from-operator --priority 1000 \
    --source-address-prefixes "$me/32" --destination-port-ranges 22 --protocol Tcp --access Allow -o none
  # Safety net only: auto-shutdown deallocates (stops the hourly cost) but keeps the group; delete still has to run.
  az vm auto-shutdown -g "$RG" -n "$VM" --time "$shutdown" -o none
  echo "auto-shutdown at $shutdown UTC; SSH allowed from $me only"
  until ssh "${ssh_opts[@]}" -o ConnectTimeout=5 "$ADMIN@$(ip)" true 2>/dev/null; do sleep 5; done
  scp "${ssh_opts[@]}" -q -r "$here/Dockerfile" "$here/zoomus.conf" "$here/50-zoom-settings" "$here"/*.sh "$ADMIN@$(ip):"
  ssh "${ssh_opts[@]}" "$ADMIN@$(ip)" 'mkdir -p kit && mv Dockerfile zoomus.conf 50-zoom-settings ./*.sh kit/ && bash kit/setup.sh'
  echo "ready. Next: vm.sh tunnel (in another terminal), then vm.sh ssh"
  ;;
ssh) exec ssh "${ssh_opts[@]}" "$ADMIN@$(ip)" ;;
tunnel)
  echo "open https://localhost:3001 (self-signed certificate)"
  exec ssh "${ssh_opts[@]}" -N -L 3001:127.0.0.1:3001 "$ADMIN@$(ip)"
  ;;
fetch)
  mkdir -p "$out/rec"
  ssh "${ssh_opts[@]}" "$ADMIN@$(ip)" 'sudo docker cp zoomrec:/config/rec -' | tar -x -C "$out"
  ls -la "$out/rec" "$out/rec/shots"
  ;;
delete)
  az group delete -n "$RG" --yes
  echo "resource group $RG exists: $(az group exists -n "$RG")"
  rm -f "$out/known_hosts" "$key" "$key.pub"
  ;;
*) sed -n '2,8p' "$0" | sed 's/^# \{0,1\}//'; exit 2 ;;
esac
