#!/usr/bin/env bash
# The recorder VM (#127, ADR-0008): made, checked, changed and removed. Runs on the laptop, signed in with az; every
# subcommand but status is a production step (docs/runbooks/recorder-vm.md says when and what it costs).
#   recorder-vm.sh [--dry-run] <subcommand>     --dry-run prints each az command and runs none
#   create <size> <commit sha> <https://app>    the VM (no public IP, no inbound rule), Docker, the recorder and its token,
#                                               and the main VM's managed identity with the role that starts and stops it
#   status                                      size, power, network and role (read only)
#   rotate-token                                a new recorder token, made on the VM; prints the SQL for its SHA-256
#   set-image <commit sha>                      run the recorder image CI built from another commit on main
#   resize <size>                               Standard_D2as_v4 or Standard_D4as_v4
#   delete                                      remove all of it (only what is tagged purpose=course-manager-recorder, its
#                                               own role, and unattached disks named <the VM>_...)
# create can be run again after a failure: it goes on from what is there. Every subcommand leaves the VM deallocated.
# Settings (env): RECORDER_VM_NAME (cm-recorder).
set -euo pipefail
shopt -s inherit_errexit # a failed az inside $(...) stops the script, never reads as "not there"
repo=$(cd "$(dirname "$0")/.." && pwd)
# Not RG and VM: the provisioning runbook has operators export those for the main VM.
RG=course-manager-rg MAIN_VM=course-manager-vm NAME=${RECORDER_VM_NAME:-cm-recorder} TAG=course-manager-recorder
NSG=$NAME-nsg VNET=$NAME-vnet ROLE="Course-manager recorder start and stop ($NAME)"
ACTIONS="Microsoft.Compute/virtualMachines/deallocate/action Microsoft.Compute/virtualMachines/instanceView/read Microsoft.Compute/virtualMachines/read Microsoft.Compute/virtualMachines/start/action"
IMAGE_REPO=piragenth-satkunananthan/course-manager-recorder

exec 3>&1 # so --dry-run's commands show even where a command's output is captured
die() { echo "recorder-vm.sh: $1" >&2; exit 1; }
usage() { sed -n '2,14p' "$0" | sed 's/^# \{0,1\}//'; exit 2; }

DRY=
if [[ ${1:-} == --dry-run ]]; then DRY=1; shift; fi
az() { if [[ $DRY ]]; then echo "+ az ${*@Q}" >&3; else command az "$@"; fi; }
# ask WHEN_DRY AZ-ARGS...: az's answer as plain text; with --dry-run, WHEN_DRY.
ask() { local dry=$1; shift; az "$@" -o tsv || return; [[ ! $DRY ]] || echo "$dry"; }

[[ $NAME =~ ^[A-Za-z0-9-]+$ ]] || die "RECORDER_VM_NAME takes letters, digits and - only"
[[ ${NAME,,} != "${MAIN_VM,,}" ]] || die "$NAME is the main VM: never touched by this script"

# The purpose tag of the $2 of kind $1 ("network nic" is two words); empty when there is none of that name.
# shellcheck disable=SC2086
tag_of() { ask "${ASSUME-$TAG}" $1 list -g "$RG" --query "[?name=='$2'].[tags.purpose]"; }
power() { ask "VM deallocated" vm show -d -g "$RG" -n "$NAME" --query powerState; }

# The VM exists, is the recorder's, and is off. A running one may be recording a class.
need_ours() {
  local tag state
  tag=$(tag_of vm "$NAME")
  [[ $tag ]] || die "there is no VM $NAME in $RG: run create"
  [[ $tag == "$TAG" ]] || die "VM $NAME is not tagged purpose=$TAG: not touching it"
  state=$(power)
  [[ $state != "VM running" && $state != "VM starting" ]] ||
    die "$NAME is running, so a class may be being recorded. Wait until the worker deallocates it, or, if no class is on: az vm deallocate -g $RG -n $NAME"
}

need_size() { [[ $1 == Standard_D2as_v4 || $1 == Standard_D4as_v4 ]] || die "size must be Standard_D2as_v4 or Standard_D4as_v4 (ADR-0008)"; }

# The image is pinned to a commit, and the VM pulls it with no credential, so it must be there and public.
need_image() {
  local token
  [[ $1 =~ ^[0-9a-f]{40}$ ]] || die "the image is pinned by a full 40-character commit sha on main"
  [[ ! $DRY ]] || return 0
  token=$(curl -fsS "https://ghcr.io/token?scope=repository:$IMAGE_REPO:pull" | sed -n 's/.*"token":"\([^"]*\)".*/\1/p') || true
  curl -fsS -o /dev/null -I -H "Authorization: Bearer $token" -H "Accept: application/vnd.oci.image.index.v1+json, application/vnd.docker.distribution.manifest.v2+json" \
    "https://ghcr.io/v2/$IMAGE_REPO/manifests/$1" ||
    die "ghcr.io/$IMAGE_REPO:$1 can't be pulled without signing in: has CI pushed it, and is the package public? (runbook, Before you start)"
}

# From the moment the VM may be on until it is deallocated, any way out of this script deallocates it.
tmp=$(mktemp -d) on='' HASH=''
stop_vm() { az vm deallocate -g "$RG" -n "$NAME" -o none && on=''; }
finish() {
  local code=$?
  trap - EXIT
  rm -rf "$tmp"
  if [[ $on ]]; then
    if [[ ! $(tag_of vm "$NAME" || echo unknown) ]]; then
      # Stopping az doesn't stop what it asked Azure for.
      echo "Azure may still be creating $NAME, which then runs and is billed by the hour. In a few minutes, check with status; if it is running: az vm deallocate -g $RG -n $NAME" >&2
    elif stop_vm; then echo "stopped early; $NAME is deallocated" >&2
    else echo "$NAME MAY BE STILL RUNNING, and billed by the hour until this works: az vm deallocate -g $RG -n $NAME" >&2; fi
  fi
  exit "$code"
}
trap finish EXIT

# The script that runs on the VM as root: vm_script IMAGE APP_URL ROTATE (empty: keep what the VM has). It can be run again.
# Run Command keeps the script and its output on the VM (/var/lib/waagent), and Azure sees both, so neither has a secret.
vm_script() {
  printf "#!/bin/sh\nIMAGE='%s'\nAPP_URL='%s'\nROTATE='%s'\nUNIT='%s'\n" "$1" "$2" "$3" "$(base64 -w0 "$repo/recorder/recorder.service")"
  cat <<'EOF'
set -eu
exec 3>&1 >/dev/null # only the hash is printed: Run Command returns the last 4 KB
fail() { echo "recorder setup: $1" >&2; exit 1; }
dir=/etc/course-manager
cloud-init status --wait || true # the first boot's own setup

# Docker from its own repository: Ubuntu's would be upgraded, and restarted, by unattended-upgrades during a class.
if ! systemctl is-active -q docker; then
  export DEBIAN_FRONTEND=noninteractive
  install -m 755 -d /etc/apt/keyrings
  curl -fsSL --retry 5 https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
  chmod a+r /etc/apt/keyrings/docker.asc
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo "$VERSION_CODENAME") stable" >/etc/apt/sources.list.d/docker.list
  # Ubuntu's own daily job may be at it on a new VM. Lock::Timeout waits for dpkg's lock, not for the package lists' one.
  n=0
  until said=$(apt-get -qq update 2>&1); do n=$((n + 1)); [ $n -lt 30 ] || fail "apt-get update: $said"; sleep 10; done
  apt-get -qq -y -o DPkg::Lock::Timeout=300 install docker-ce docker-ce-cli containerd.io
fi
# Security updates restart nothing by themselves during a class; the VM boots fresh for the next one anyway.
mkdir -p /etc/needrestart/conf.d
echo "\$nrconf{restart} = 'l';" >/etc/needrestart/conf.d/recorder.conf

install -m 700 -d $dir
old() { sed -n "s/^$1=//p" $dir/recorder.env 2>/dev/null || true; }
[ -n "$IMAGE" ] || IMAGE=$(old RECORDER_IMAGE)
[ -n "$APP_URL" ] || APP_URL=$(old RECORDER_APP_URL)
{ [ -n "$IMAGE" ] && [ -n "$APP_URL" ]; } || fail "it was never set up: run create"
curl -fsS -m 30 --retry 3 -o /dev/null "$APP_URL/api/health" || fail "can't reach the app at $APP_URL"
docker image inspect "$IMAGE" >/dev/null 2>&1 || docker pull -q "$IMAGE" || fail "couldn't pull $IMAGE"

# The token is made here and never leaves this VM; the app gets only its SHA-256.
if [ -n "$ROTATE" ] || [ ! -s $dir/recorder-token ]; then
  (umask 077 && openssl rand -base64 32 | tr -d '\n' >$dir/recorder-token.new)
  [ "$(wc -c <$dir/recorder-token.new)" -eq 44 ] || fail "couldn't make a token"
  mv $dir/recorder-token.new $dir/recorder-token
fi
(umask 077 && printf 'RECORDER_IMAGE=%s\nRECORDER_APP_URL=%s\n' "$IMAGE" "$APP_URL" >$dir/recorder.env.new)
mv $dir/recorder.env.new $dir/recorder.env

echo "$UNIT" | base64 -d >/etc/systemd/system/recorder.service
systemctl daemon-reload
systemctl enable -q recorder
systemctl restart recorder || fail "recorder.service didn't start"
up() { [ "$(docker inspect -f '{{.State.Running}}' recorder 2>/dev/null)" = true ]; }
i=0
until up; do i=$((i + 1)); [ $i -lt 60 ] || fail "the recorder's container didn't start"; sleep 2; done
sleep 10
up || fail "the recorder's container started and stopped"
for url in "http://169.254.169.254/metadata/instance?api-version=2021-02-01" "http://168.63.129.16/?comp=versions"; do
  code=0
  docker exec recorder curl -s -m 5 -o /dev/null -H Metadata:true "$url" || code=$?
  [ $code -eq 28 ] || fail "the container isn't kept from $url (curl exit $code, not a timeout)"
done
docker image prune -af # the image before this one; never the volumes, which hold recordings not yet uploaded
printf 'recorder-token-sha256 %s\n' "$(sha256sum <$dir/recorder-token | cut -c1-64)" >&3
EOF
}

# on_vm IMAGE APP_URL ROTATE: runs it on the VM and sets HASH. az exits 0 even when the script failed, so its last line tells.
on_vm() {
  local said
  vm_script "$@" >"$tmp/setup.sh"
  [[ ! $DRY ]] || sed 's/^/    /' "$tmp/setup.sh"
  echo "setting up $NAME (the first time takes about 10 minutes)"
  said=$(ask "recorder-token-sha256 $(printf '0%.0s' {1..64})" vm run-command invoke -g "$RG" -n "$NAME" \
    --command-id RunShellScript --scripts "@$tmp/setup.sh" --query "value[0].message") ||
    die "Run Command failed. If RECORDER_VM_ID is set on the main VM, the worker deallocates an idle recorder within a minute: pause it first (runbook, Before a change)"
  HASH=$(sed -n 's/^recorder-token-sha256 \([0-9a-f]\{64\}\)$/\1/p' <<<"$said")
  [[ $HASH ]] || die "the setup on $NAME didn't finish. It said:"$'\n'"$said"
}
change_on_vm() {
  on=1
  az vm start -g "$RG" -n "$NAME" -o none
  on_vm "$@"
  stop_vm
}

# The same SQL adds the first token and replaces an old one.
print_sql() {
  cat <<EOF

On the main VM, let the app accept this token, and no other:
  cd /opt/course-manager && sudo docker compose exec -T postgres psql -U app -d course_manager <<'SQL'
  begin;
  insert into recorder_token (token_hash) values ('$HASH') on conflict do nothing;
  delete from recorder_token where token_hash <> '$HASH';
  commit;
SQL
EOF
}

create() {
  local size=$1 sha=$2 app=$3 tag has loc id group principal found role assigned
  need_size "$size"
  [[ $app =~ ^https://[A-Za-z0-9.-]+$ ]] || die "the app's address looks like https://host, with no path"
  need_image "$sha"
  tag=$(ASSUME='' tag_of vm "$NAME")
  if [[ $tag ]]; then
    need_ours
    has=$(ask "$size" vm show -g "$RG" -n "$NAME" --query hardwareProfile.vmSize)
    [[ $has == "$size" ]] || die "$NAME exists with another size: use resize"
    change_on_vm "ghcr.io/$IMAGE_REPO:$sha" "$app" ''
  else
    loc=$(ask '<region>' vm show -g "$RG" -n "$MAIN_VM" --query location)
    # Its own network, joined to nothing. The subnet's default outbound access is on, on purpose: it is free, where a public
    # IP costs $3.65 a month and a NAT gateway $33 even while the VM is deallocated (runbook, What it costs).
    az network nsg create -g "$RG" -n "$NSG" -l "$loc" --tags purpose=$TAG -o none
    has=$(ASSUME='' tag_of "network vnet" "$VNET")
    [[ $has ]] ||
      az network vnet create -g "$RG" -n "$VNET" -l "$loc" --address-prefixes 10.77.0.0/24 --tags purpose=$TAG -o none
    az network vnet subnet create -g "$RG" --vnet-name "$VNET" -n default --address-prefixes 10.77.0.0/24 \
      --network-security-group "$NSG" --default-outbound true -o none
    # Azure wants an SSH key; nothing can reach port 22, so this one's private half is thrown away.
    ssh-keygen -q -t ed25519 -N '' -C unused -f "$tmp/key"
    on=1
    az vm create -g "$RG" -n "$NAME" -l "$loc" --image Ubuntu2404 --size "$size" \
      --storage-sku StandardSSD_LRS --os-disk-size-gb 32 --os-disk-delete-option Delete --nic-delete-option Delete \
      --vnet-name "$VNET" --subnet default --public-ip-address '' --nsg '' \
      --admin-username cmadmin --authentication-type ssh --ssh-key-values "$tmp/key.pub" --tags purpose=$TAG -o none
    on_vm "ghcr.io/$IMAGE_REPO:$sha" "$app" ''
    stop_vm
  fi

  # The main VM's identity may read, start and deallocate this VM, and nothing else (ADR-0008, D3).
  id=$(ask '<recorder VM id>' vm show -g "$RG" -n "$NAME" --query id)
  principal=$(ask '' vm show -g "$RG" -n "$MAIN_VM" --query identity.principalId)
  if [[ ! $principal ]]; then
    az vm identity assign -g "$RG" -n "$MAIN_VM" -o none
    principal=$(ask "<main VM's identity>" vm show -g "$RG" -n "$MAIN_VM" --query identity.principalId)
  fi
  # Assignable in the resource group, as Microsoft advises against a single resource there; assigned on this VM only.
  group=$(group_id)
  found=$(ASSUME='' find_role "$group" "[0].[id, join(' ', sort(permissions[0].actions)), join(' ', assignableScopes)]")
  mapfile -t role <<<"$found"
  if [[ ! $found ]]; then
    role[0]=$(ask '<role id>' role definition create --query id --role-definition \
      "{\"Name\": \"$ROLE\", \"Description\": \"Course-manager's worker starts and deallocates the recorder VM (ADR-0008)\", \"Actions\": [\"${ACTIONS// /\", \"}\"], \"AssignableScopes\": [\"$group\"]}")
  elif [[ ${role[1]} != "$ACTIONS" || ${role[2],,} != "${group,,}" ]]; then
    die "the role \"$ROLE\" exists with other actions or scopes: run delete, then create"
  fi
  assigned=$(ask '' role assignment list --scope "$id" --fill-principal-name false --query "[?principalId=='$principal'].id")
  if [[ ! $assigned ]]; then
    # A new role and identity take a while to be known everywhere.
    for ((i = 1; ; i++)); do
      az role assignment create --role "${role[0]}" --assignee-object-id "$principal" --assignee-principal-type ServicePrincipal --scope "$id" -o none && break
      ((i < 6)) || die "couldn't assign the role: run create again in a few minutes"
      sleep "${RETRY_S:-15}"
    done
  fi

  echo; echo "$NAME is ready and deallocated."
  print_sql
  cat <<EOF

Last, when the SQL is in: this line in /opt/course-manager/.env on the main VM (in place of any RECORDER_VM_ID there), then
\`sudo docker compose up -d worker\`. From then on the worker starts and deallocates $NAME:
  RECORDER_VM_ID=$id
EOF
}

group_id() { ask '<resource group id>' group show -n "$RG" --query id; }
# find_role GROUP-ID QUERY
find_role() { ask "${ASSUME-<role id>}" role definition list --scope "$1" --name "$ROLE" --custom-role-only true --query "$2"; }

status() {
  local principal
  az vm show -d -g "$RG" -n "$NAME" --query "{size:hardwareProfile.vmSize, power:powerState, publicIp:publicIps, purpose:tags.purpose, provisioning:provisioningState}" -o table
  echo; echo "Rules of its own that let anything in (none is right):"
  az network nsg rule list -g "$RG" --nsg-name "$NSG" --query "[].{name:name, direction:direction, access:access}" -o table
  echo; echo "What the main VM's identity may do (one line, on $NAME only, is right):"
  principal=$(ask "<main VM's identity>" vm show -g "$RG" -n "$MAIN_VM" --query identity.principalId)
  if [[ $principal ]]; then
    az role assignment list --all --fill-principal-name false --query "[?principalId=='$principal'].{role:roleDefinitionName, scope:scope}" -o table
  else echo "the main VM has no managed identity"; fi
}

# drop KIND NAME [FLAG]: deletes it if it is there; stops if it isn't the recorder's.
drop() {
  local tag
  tag=$(tag_of "$1" "$2")
  [[ $tag ]] || return 0
  [[ $tag == "$TAG" ]] || die "$1 $2 is not tagged purpose=$TAG: not deleting it"
  # shellcheck disable=SC2086 # "network nic" is two words
  az $1 delete -g "$RG" -n "$2" ${3:+"$3"} -o none
}

delete() {
  local tag group role one all
  tag=$(tag_of vm "$NAME")
  if [[ $tag ]]; then need_ours; else echo "VM $NAME is already gone; removing what is left"; fi
  # The role first, and also when the VM was deleted another way. Only this role's own assignments: --all lists everyone's.
  group=$(group_id)
  role=$(find_role "$group" "[0].id")
  if [[ $role ]]; then
    all=$(ask '<assignment-id>' role assignment list --all --fill-principal-name false --query "[?roleDefinitionId=='$role'].id")
    for one in $all; do az role assignment delete --ids "$one" -o none; done
    az role definition delete --name "$ROLE" --scope "$group" --custom-role-only true -o none
  fi
  drop vm "$NAME" --yes
  # The VM takes its network card and disk with it; these are for one that was never finished.
  drop "network nic" "${NAME}VMNic"
  all=$(ask "${NAME}_disk" disk list -g "$RG" --query "[?starts_with(name, '${NAME}_') && !managedBy].name")
  for one in $all; do az disk delete -g "$RG" -n "$one" --yes -o none; done
  drop "network vnet" "$VNET"
  drop "network nsg" "$NSG"
  cat <<EOF
Removed. Left on the main VM, for you: empty RECORDER_VM_ID in .env, delete the row in recorder_token, and turn its managed
identity off if nothing else uses it (runbook, Remove everything).
EOF
}

cmd=${1:-}; shift || true
case $cmd:$# in
create:3) create "$@" ;;
status:0) status ;;
rotate-token:0) need_ours; change_on_vm '' '' 1; print_sql ;;
set-image:1) need_image "$1"; need_ours; change_on_vm "ghcr.io/$IMAGE_REPO:$1" '' ''; echo "$NAME runs $1 from its next start" ;;
resize:1) need_size "$1"; need_ours; az vm resize -g "$RG" -n "$NAME" --size "$1" -o none; echo "$NAME is $1 from its next start" ;;
delete:0) delete ;;
*) usage ;;
esac
