#!/bin/bash
# #74 spike: join a Zoom meeting with the official Linux app and record screen + Zoom's sound.
# Ran inside a linuxserver/webtop:ubuntu-xfce container (Zoom 7.2.5 .deb, ffmpeg, xdotool installed; chmod 711 /defaults
# so the desktop user reaches PulseAudio). The Join and "Join with Computer Audio" clicks were done by hand with
# xdotool at fixed positions in this run; the real recorder must find them reliably.
#   record.sh <meeting id> <passcode> <minutes>
set -u
ID=$1 PWD_=$2 MIN=${3:-5}
export DISPLAY=:1 PULSE_SERVER=unix:/defaults/native HOME=/config
OUT=/config/rec; mkdir -p $OUT/shots; rm -f $OUT/shots/*
log() { echo "$(date +%T) $*"; }
pkill -f /opt/zoom/zoom 2>/dev/null; sleep 1
xrandr -s 1280x1024 2>/dev/null; W=1280x1024
log "opening Zoom"
/opt/zoom/ZoomLauncher "zoommtg://zoom.us/join?action=join&confno=$ID&pwd=$PWD_&uname=Course-manager%20recorder" >/dev/null 2>&1 &
ffmpeg -loglevel error -y -f x11grab -framerate 15 -video_size $W -i :1 -f pulse -i output.monitor \
  -c:v libx264 -preset veryfast -crf 30 -pix_fmt yuv420p -c:a aac -b:a 96k -t $((MIN*60)) $OUT/test.mp4 &
FF=$!
for t in $(seq 1 30); do
  WIN=$(xdotool search --onlyvisible --name "Zoom Meeting" 2>/dev/null | head -1)
  if [ -n "$WIN" ]; then sleep 3; xdotool windowactivate --sync $WIN key Return 2>/dev/null; log "pressed Join on the preview"; break; fi
  sleep 2
done
for i in $(seq 0 20 $((MIN*60))); do
  sleep 20
  ffmpeg -loglevel error -y -f x11grab -video_size $W -i :1 -frames:v 1 $OUT/shots/$(printf %03d $i).png
  log "shot $i s; windows: $(xdotool search --onlyvisible --name . getwindowname %@ 2>/dev/null | grep -iv 'xfce\|desktop\|panel' | tr '\n' '|' | cut -c1-150)"
  log "mem: $(free -m | awk '/Mem/{print $3" MB used"}'); zoom rss: $(ps -C zoom -o rss= | awk '{s+=$1}END{print int(s/1024)" MB"}')"
done
wait $FF
log "recorded: $(du -h $OUT/test.mp4 | cut -f1)"
