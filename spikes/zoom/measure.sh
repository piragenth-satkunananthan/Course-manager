#!/bin/bash
# #125: record Zoom's shared screen with Zoom's sound for <minutes> (D11 as changed 2026-12-20: Zoom full screen on a
# 1920x1080 desktop, only the share's area, 15 fps, H.264 CRF 23 + AAC) and log CPU, memory
# and disk every 5 s to a CSV; print the numbers the test needs at the end. SIGINT stops early and keeps the file:
# docker exec without -t passes no Ctrl-C, so stop it with: docker exec -u abc zoomrec pkill -INT -f measure.sh
#   docker exec -u abc zoomrec measure.sh <minutes>
set -euo pipefail
min=${1:?usage: measure.sh <minutes>}
out=${OUT:-$HOME/rec}; mkdir -p "$out"
base=$out/$(date -u +%Y%m%dT%H%M%SZ)
size=$(xdpyinfo | awk '/dimensions:/{print $2}')
[[ $size == 1920x1080 ]] || { echo "the desktop is $size, not 1920x1080: check SELKIES_MANUAL_* in the Dockerfile" >&2; exit 1; }
# Full screen through the window manager (Zoom's own setting is unconfirmed on Linux), then find the share once.
# shortcut: the area is found once, at the start; #127 must start a new part when the layout changes (share starts/stops).
wmctrl -F -r Meeting -b add,fullscreen || echo "no window titled Meeting: recording the whole screen" >&2
sleep 3
import -window root "$base.area.png"
read -r w h x y < <(share-area.sh "$base.area.png")
echo "recording the area ${w}x${h} at $x,$y (screenshot: $base.area.png)"
# Zoom plays into the default sink; its monitor is what the meeting sounds like.
mon="$(pactl get-default-sink).monitor"

# CRF 23 instead of the #74 spike's 30: at 30, small text on slides smeared (#125 test). No pointer in the recording.
ffmpeg -nostdin -hide_banner -loglevel warning -progress "$base.progress" \
  -f x11grab -draw_mouse 0 -framerate 15 -video_size "${w}x${h}" -i "$DISPLAY+$x,$y" -f pulse -i "$mon" \
  -c:v libx264 -preset veryfast -crf 23 -pix_fmt yuv420p -c:a aac -b:a 96k \
  -t $((min * 60)) "$base.mp4" 2>"$base.ffmpeg.log" &
ff=$!
trap 'kill -TERM $ff 2>/dev/null' INT TERM # ffmpeg finishes the mp4 on TERM

ncpu=$(nproc)
# Total, idle+iowait and steal jiffies. Steal (time the hypervisor held back, e.g. a B-series VM out of CPU credits)
# isn't work done here, so it is logged apart from busy.
vm_cpu() { awk '/^cpu /{print $2+$3+$4+$5+$6+$7+$8+$9, $5+$6, $9}' /proc/stat; }
ct_cpu() { awk '/^usage_usec/{print $2}' /sys/fs/cgroup/cpu.stat; }
read -r t0 i0 s0 < <(vm_cpu); c0=$(ct_cpu); w0=$(date +%s%N); start=$w0
echo "elapsed_s,cpu_vm_pct,steal_pct,cpu_container_pct,mem_container_mb,mem_available_mb,rss_zoom_mb,disk_used_mb,file_mb" >"$base.csv"
echo "recording $min min to $base.mp4 (pkill -INT -f measure.sh stops early)"
while kill -0 $ff 2>/dev/null; do
  sleep 5
  read -r t1 i1 s1 < <(vm_cpu); c1=$(ct_cpu); w1=$(date +%s%N)
  # Like docker stats: memory in use without the reclaimable file cache.
  mem=$(awk -v cur="$(cat /sys/fs/cgroup/memory.current)" '/^inactive_file /{printf "%d", (cur-$2)/1048576}' /sys/fs/cgroup/memory.stat)
  # The container sees the VM's /proc/meminfo: what the whole VM still has free for new work.
  avail=$(awk '/^MemAvailable:/{printf "%d", $2/1024}' /proc/meminfo)
  rss=$(ps -eo comm=,rss= | awk 'tolower($1) ~ /^zoom/ {s+=$2} END {printf "%d", s/1024}')
  disk=$(df -m --output=used "$out" | tail -1 | tr -d ' ')
  file=$(stat -c %s "$base.mp4" 2>/dev/null | awk '{printf "%.1f", $1/1048576}' || echo 0)
  awk -v e="$(((w1 - start) / 1000000000))" -v dt=$((t1 - t0)) -v di=$((i1 - i0)) -v ds=$((s1 - s0)) -v dc=$((c1 - c0)) -v dw=$(((w1 - w0) / 1000)) -v n="$ncpu" \
    -v m="$mem" -v a="$avail" -v r="$rss" -v d="$disk" -v f="${file:-0}" \
    'BEGIN {printf "%d,%.1f,%.1f,%.1f,%d,%d,%d,%d,%s\n", e, dt ? 100*(dt-di-ds)/dt : 0, dt ? 100*ds/dt : 0, 100*dc/(dw*n), m, a, r, d, f}' >>"$base.csv"
  t0=$t1 i0=$i1 s0=$s1 c0=$c1 w0=$w1
done
wait $ff || echo "ffmpeg exited with $? (see $base.ffmpeg.log)"

dur=$(ffprobe -v error -show_entries format=duration -of csv=p=0 "$base.mp4")
bytes=$(stat -c %s "$base.mp4")
last() { grep "^$1=" "$base.progress" | tail -1 | cut -d= -f2; }
echo "--- $base.mp4"
ffprobe -v error -show_entries stream=codec_name,width,height,avg_frame_rate,sample_rate -of compact=p=0 "$base.mp4"
awk -v b="$bytes" -v d="$dur" 'BEGIN {printf "duration %.0f s, size %.1f MB, %.0f MB per hour\n", d, b/1048576, b/1048576/d*3600}'
total=$(awk '/^MemTotal:/{printf "%d", $2/1024}' /proc/meminfo)
awk -F, -v t="$total" 'NR>1 {v+=$2; s+=$3; c+=$4; n++; if ($2>pv) pv=$2; if ($3>ps) ps=$3; if ($4>pc) pc=$4; if ($5>pm) pm=$5
    if (la == "" || $6<la) la=$6; if ($7>pz) pz=$7}
  END {printf "CPU whole VM: average %.0f%%, peak %.0f%%; steal: average %.0f%%, peak %.0f%%; container: average %.0f%%, peak %.0f%%\n", v/n, pv, s/n, ps, c/n, pc;
       printf "peak memory: container %d MB, Zoom processes %d MB; whole VM in use %d MB of %d MB (lowest MemAvailable %d MB)\n", pm, pz, t-la, t, la}' "$base.csv"
# ffmpeg drops a burst while it lines the screen up with the sound at the start; only drops after that matter.
early=$(awk -F= '/^out_time_us=/ {t = $2} /^drop_frames=/ && t <= 10000000 {d = $2} END {print d + 0}' "$base.progress")
echo "frames $(last frame), duplicated $(last dup_frames), dropped $(last drop_frames) ($early in the first 10 s)"
echo "disk used, free: $(df -h --output=used,avail "$out" | tail -1)"
echo "samples: $base.csv"
