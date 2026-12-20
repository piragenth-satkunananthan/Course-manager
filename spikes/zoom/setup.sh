#!/bin/bash
# #125: install Docker if missing, build the recorder image and start the zoomrec container. Runs on the test VM
# (vm.sh create calls it) or locally to try the kit. Extra arguments go to docker build.
set -euo pipefail
cd "$(dirname "$0")"
if ! command -v docker >/dev/null; then
  sudo cloud-init status --wait >/dev/null 2>&1 || true # first-boot apt runs hold the lock until then
  # Ubuntu's own Docker, not pinned: the VM lives for one test afternoon. The image's contents are pinned.
  sudo apt-get update -q && sudo DEBIAN_FRONTEND=noninteractive apt-get install -y -q docker.io docker-buildx
  # So rec needs no sudo: sudo logs the whole docker exec line, meeting passcode included, to the auth journal.
  # Takes effect from the next login, so this run still uses sudo below.
  sudo usermod -aG docker "$USER"
fi
d=(docker); [[ -w /var/run/docker.sock ]] || d=(sudo docker)
"${d[@]}" build "$@" -t cm-zoom-recorder .
# The desktop (Selkies, HTTPS on 3001) listens on the VM's loopback only: vm.sh tunnel reaches it over SSH.
"${d[@]}" run -d --name zoomrec --shm-size=1gb -e PUID=1000 -e PGID=1000 -e TZ=Etc/UTC \
  -p 127.0.0.1:3001:3001 -v zoomrec-config:/config cm-zoom-recorder
for _ in $(seq 60); do
  "${d[@]}" exec -u abc zoomrec xdpyinfo >/dev/null 2>&1 && break
  sleep 2
done
"${d[@]}" exec -u abc zoomrec sh -c 'xdpyinfo | grep dimensions; join.sh --self-check && share-area.sh --self-check'
echo "zoomrec is running"
