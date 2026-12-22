#!/bin/bash
# The recorder agent (#127, spec #124 D4, D7, D8, D11; ADR-0008). Runs as root in the recorder container (it alone reads
# the root-only token file) and runs everything on the desktop as the desktop user, abc. Asks the app for its next class
# every 30 s; for each: joins Zoom as "<name> (recorder)", waits to be let in, records Zoom's shared screen in parts (a
# new part when the share's area changes), leaves per D8, joins the parts, uploads to Drive and reports each status.
#   agent.sh                 the service (svc-recorder runs it)
#   agent.sh --self-check    the checks that need ImageMagick, Tesseract and ffmpeg (run when the image is built)
set -uo pipefail
HERE=$(dirname "$(readlink -f "$0")")
# shellcheck source=SCRIPTDIR/lib.sh
. "$HERE/lib.sh"

REC_DIR=${RECORDER_DIR:-/config/recordings}
SHOT=/config/.recorder-screen.png
export DISPLAY=${DISPLAY:-:1} HOME=/config
REASON_LINK="the class's Zoom link couldn't be opened"
REASON_ENDED="the meeting ended before the recorder was let in"
REASON_FFMPEG="the recording couldn't start"
REASON_PARTS="the recording couldn't be put together"

desk() { s6-setuidgid abc "$@"; } # on the desktop, as its user
can_sudo() { [[ -u /usr/bin/sudo ]] || desk sudo -n true 2>/dev/null; }

titles() { desk wmctrl -lx 2>/dev/null | awk 'tolower($3) ~ /zoom/ {$1 = $2 = $3 = $4 = ""; sub(/^ +/, ""); print}' | paste -sd'|'; }

screenshot() { # sets AREA, the shared screen's W H X Y (the whole screen when nothing is shared)
  desk import -window root "$SHOT" 2>/dev/null && AREA=$("$HERE/share-area.sh" "$SHOT") || AREA="1920 1080 0 0"
}

look() { # sets AREA, TEXT (Zoom's own words: OCR with the share blanked) and TITLES
  screenshot
  TEXT=$(ocr_text "$SHOT" "$AREA")
  TITLES=$(titles)
}

# Click the middle of the first place OCR finds these words in a row on the whole screen (#125: "join with" on the
# audio dialog, whose last word OCR reads as "audi").
press_text() {
  local xy
  xy=$(tesseract "$SHOT" - tsv 2>/dev/null | awk -F'\t' -v want="$1" 'BEGIN {n = split(want, w, " ")}
    NR > 1 && $12 != "" {i++; word[i] = tolower($12); x[i] = $7; y[i] = $8; r[i] = $7 + $9; b[i] = $8 + $10}
    END {for (s = 1; s + n - 1 <= i; s++) {ok = 1; for (k = 1; k <= n; k++) if (word[s+k-1] != w[k]) ok = 0
      if (ok) {printf "%d %d", (x[s] + r[s+n-1]) / 2, (y[s] + b[s+n-1]) / 2; exit}}}')
  [[ -n $xy ]] || return 1
  # shellcheck disable=SC2086 # two numbers
  desk xdotool mousemove $xy click 1
  log "pressed \"$1\""
}

press_preview() { # the video preview's Join: Return on its window, as in the #74 spike
  local win
  win=$(desk xdotool search --onlyvisible --name "Zoom Meeting" 2>/dev/null | head -1)
  [[ -n $win ]] && desk xdotool windowactivate --sync "$win" key Return && log "pressed Join on the preview"
}

join_meeting() { # $1 link, $2 name. The link is never logged, and Zoom's launcher output can echo it, so that goes nowhere.
  local url
  url=$(zoom_url "$1" "$2") || return 1
  leave_meeting
  log "opening $(mask_url "$url")"
  # shortcut: the link is on ZoomLauncher's command line (/proc/<pid>/cmdline), as ZoomLauncher takes it no other way;
  # the VM runs only this and has no inbound ports. Upgrade if Zoom gets a way to pass it on stdin or in a file.
  desk nohup /opt/zoom/ZoomLauncher "$url" >/dev/null 2>&1 &
}

leave_meeting() { pkill -x zoom && sleep 2; return 0; }

fullscreen() { desk wmctrl -F -r Meeting -b add,fullscreen 2>/dev/null; } # through the window manager, as in #125

start_part() { # $1 W H X Y: a new part of only that area, no pointer, 15 fps, CRF 23, Zoom's sound (D11). Sets FF.
  local w h x y mon
  read -r w h x y <<<"$1"
  PART=$((PART + 1))
  mon="$(desk pactl get-default-sink).monitor" # what the meeting sounds like
  desk ffmpeg -nostdin -hide_banner -loglevel warning \
    -f x11grab -draw_mouse 0 -framerate 15 -video_size "${w}x${h}" -i "$DISPLAY+$x,$y" -f pulse -i "$mon" \
    -c:v libx264 -preset veryfast -crf 23 -pix_fmt yuv420p -c:a aac -b:a 96k \
    "$DIR/$(printf 'part-%03d.mp4' "$PART")" 2>>"$DIR/ffmpeg.log" &
  FF=$!
  log "part $PART: ${w}x${h} at $x,$y"
}

stop_part() { kill -TERM "$FF" 2>/dev/null && wait "$FF"; return 0; } # ffmpeg finishes the mp4 on TERM (and exits 255)

# One class, from /api/recorder/next's JSON.
record_class() {
  local j=$1 id date start end leave give_up state last="" waited="" away=0 now next cur prev file_name
  id=$(jq -r .id <<<"$j")
  date=$(jq -r .date <<<"$j")
  start=$(jq -r .startTime <<<"$j")
  end=$(jq -r '.endTime // empty' <<<"$j")
  file_name=$(drive_name "$j")
  leave=$(leave_at "$date" "$start" "$end")
  give_up=$(give_up_at "$date" "$start")
  DIR=$REC_DIR/$id PART=0
  mkdir -p "$DIR" && chown abc:abc "$DIR"
  log "class $id: leaving by $(date -u -d "@$leave" +%FT%TZ)"
  join_meeting "$(jq -r .link <<<"$j")" "$(jq -r .joinAs <<<"$j")" || { report "$id" failed "$REASON_LINK"; return; }

  # Until it is in the meeting: the screens settings don't skip are pressed (#125), the waiting room is reported once.
  while :; do
    now=$(date +%s)
    if ((now >= give_up || now >= leave)); then
      leave_meeting
      report "$id" failed "$(gave_up_reason "$last")"
      return
    fi
    # Full screen as soon as there is a meeting window: a share then sits on Zoom's black and is blanked for OCR, while a
    # waiting room fills the screen and is read whole (share-area.sh skips a region the size of the screen).
    fullscreen
    look
    state=$(classify "$TEXT" "$TITLES")
    [[ $state != "$last" ]] && log "state: $state"
    last=$state
    case $state in
      in_meeting) break ;;
      audio_prompt) press_text "join with" ;;
      video_preview) press_preview ;;
      waiting_room | host_not_started) [[ -n $waited ]] || { report "$id" waiting_room; waited=1; } ;;
      # #125: a host who ends the meeting while the recorder waits sends Zoom back to its home screen with no message.
      ended_by_host | removed_by_host | zoom_home)
        if [[ $state != zoom_home || -n $waited ]]; then
          leave_meeting
          report "$id" failed "$REASON_ENDED"
          return
        fi
        ;;
    esac
    sleep 3
  done

  fullscreen
  sleep 3
  screenshot
  start_part "$AREA"
  cur=$AREA prev=$AREA
  sleep 3
  if ! kill -0 "$FF" 2>/dev/null; then
    leave_meeting
    report "$id" failed "$REASON_FFMPEG"
    return
  fi
  report "$id" recording

  # While recording, only window titles say whether it is still in the meeting: OCR would read the shared screen too.
  next=$(($(date +%s) + 30))
  while :; do
    sleep 5
    now=$(date +%s)
    ((now >= leave)) && { log "the class's end + 30 minutes (D8)"; break; }
    state=$(classify "" "$(titles)")
    case $state in
      in_meeting) away=0 ;;
      audio_prompt) screenshot && press_text "join with" ;;
      removed_by_host) log "removed by the host" && break ;;
      *) ((++away >= 2)) && { log "the meeting window has gone ($state)"; break; } ;;
    esac
    kill -0 "$FF" 2>/dev/null || { log "ffmpeg stopped: a new part" && start_part "$cur"; }
    if ((now >= next)); then # the share's area again: a new part when it has changed
      next=$((now + 30))
      fullscreen
      screenshot
      [[ $(split "$cur" "$prev" "$AREA") == yes ]] && stop_part && start_part "$AREA" && cur=$AREA
      prev=$AREA
    fi
  done
  stop_part
  leave_meeting
  rm -f "$SHOT"

  join_parts "$DIR" "$DIR/class.mp4" || { report "$id" failed "$REASON_PARTS"; return; } # the parts stay for a look
  rm -f "$DIR"/part-*.mp4
  finish "$id" "$DIR/class.mp4" "$file_name"
  [[ -e $DIR/class.mp4 ]] || rm -rf "$DIR"
}

self_check() {
  local t
  t=$(mktemp -d)
  # shellcheck disable=SC2064 # t is fixed now
  trap "rm -rf '$t'" RETURN
  "$HERE/share-area.sh" --self-check || return 1
  # #125's false waiting_room: Zoom's toolbar on its dark background, and a shared slide that says "waiting room".
  magick -size 1920x1080 'xc:srgb(5,5,5)' -fill white -draw 'rectangle 300,140 1621,1000' \
    -fill black -pointsize 60 -annotate +500+500 'Our waiting room policy' \
    -fill white -pointsize 28 -annotate +860+1050 'Participants   Share   Leave' "$t/screen.png"
  local area text
  area=$("$HERE/share-area.sh" "$t/screen.png")
  text=$(ocr_text "$t/screen.png" "$area")
  [[ $text == *participants* && $text != *waiting* ]] || { echo "FAIL: OCR read the share: $text"; return 1; }
  [[ $(classify "$text" "Zoom Workplace|Meeting") == in_meeting ]] || { echo "FAIL: not in_meeting"; return 1; }
  # Two parts of different sizes into one file.
  for s in 640x360 320x240; do
    ffmpeg -nostdin -loglevel error -f lavfi -i "testsrc=size=$s:rate=15" -f lavfi -i sine -t 1 \
      -c:v libx264 -preset ultrafast -pix_fmt yuv420p -c:a aac "$t/part-00${s:0:1}.mp4" || return 1
  done
  if ! join_parts "$t" "$t/class.mp4" || [[ $(ffprobe -v error -show_entries stream=width -of csv=p=0 "$t/class.mp4" | head -1) != 640 ]]; then
    echo "FAIL: join_parts"; return 1
  fi
  can_sudo && { echo "FAIL: the desktop user can use sudo"; return 1; }
  echo "agent self-check ok"
}

if [[ ${1:-} == --self-check ]]; then self_check; exit; fi

# Fail closed: the token is root-only, so the desktop user (Zoom) must not be able to become root.
can_sudo && { log "the desktop user can use sudo: refusing to run (see 40-no-sudo)"; exit 1; }
[[ $APP_URL == https://* && -r $TOKEN_FILE ]] || { log "RECORDER_APP_URL (https) and a readable RECORDER_TOKEN_FILE are needed"; exit 1; }
until desk xdpyinfo >/dev/null 2>&1; do sleep 2; done
mkdir -p "$REC_DIR"
# A recording whose upload failed stays a week for a look by hand, then goes, so the disk doesn't fill.
find "$REC_DIR" -mindepth 1 -maxdepth 1 -mtime +7 -exec rm -rf {} +
log "recorder agent ready"
while :; do
  resend_done "$REC_DIR"
  out=$(api GET /api/recorder/next)
  case ${out##*$'\n'} in
    200) record_class "${out%$'\n'*}" ;;
    204) sleep 30 ;;
    401) log "the app refused the recorder token" && sleep 300 ;;
    *) log "next class: ${out##*$'\n'}" && sleep 60 ;;
  esac
done
