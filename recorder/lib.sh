#!/bin/bash
# The recorder agent's logic (#127, spec #124 D4, D7, D8, D11; ADR-0008), apart from the desktop so it can be tested
# (tests/unit/recorder-agent.test.ts). agent.sh sources it. Never prints a Zoom link, its passcode, the recorder token or
# a Drive upload address.
# shellcheck disable=SC2034 # REASON_* are used by agent.sh

APP_URL=${RECORDER_APP_URL:-}
TOKEN_FILE=${RECORDER_TOKEN_FILE:-/run/secrets/recorder-token}
CHUNK=${RECORDER_CHUNK_BYTES:-8388608} # Drive wants multiples of 256 KiB
RETRY_S=${RECORDER_RETRY_S:-5}
CLASS_TZ=Asia/Colombo # the app's one time zone (decision U2): /api/recorder/next gives local dates and times

log() { echo "$(date -u +%FT%TZ) $*"; }

# --- Zoom's state ----------------------------------------------------------------------------------------------------

# $1: OCR text of Zoom's own parts of the screen (lower case), $2: Zoom's window titles, |-separated. Titles first (#125:
# Zoom 7.2.5's meeting window is "Meeting", its audio dialog "Choose one of the audio conference options", and the
# window after the host removes it "Leave meeting"); OCR only for what has no title of its own.
classify() {
  local t=$1 w="|$2|"
  if [[ $w == "||" ]]; then echo no_zoom_window
  elif [[ $w == *"|Leave meeting|"* ]]; then echo removed_by_host
  elif [[ $w == *"|Choose one of the audio conference options|"* ]]; then echo audio_prompt
  elif [[ $t =~ (meeting\ has\ been\ ended|meeting\ has\ ended|ended\ by\ (the\ )?host) ]]; then echo ended_by_host
  elif [[ $t =~ (removed\ you|been\ removed|removed\ from\ (the|this)\ meeting) ]]; then echo removed_by_host
  elif [[ $t =~ (waiting\ room|let\ you\ in|let\ them\ know\ you) ]]; then echo waiting_room # #125: "We've let them know you're here"
  elif [[ $t =~ (waiting\ for\ the\ host|host\ to\ start|not\ started|hasn.t\ started) ]]; then echo host_not_started
  elif [[ $t =~ join\ with\ computer ]]; then echo audio_prompt # #125: OCR read the button as "join with computer audi"
  elif [[ $t =~ (turn\ off\ my\ video|video\ preview) ]]; then echo video_preview
  elif [[ $w == *"|Meeting|"* || $w == *"|Zoom Meeting|"* ]]; then echo in_meeting
  elif [[ $t =~ (join\ a\ meeting|sign\ in) ]]; then echo zoom_home
  else echo unknown
  fi
}

# The ImageMagick -draw that blanks the shared screen (W H X Y from share-area.sh) before OCR, so text on the host's
# slides is never read as Zoom's (#125: "waiting room" on a slide). Nothing when no share was found (the whole screen).
mask_draw() {
  local w h x y
  read -r w h x y <<<"$1"
  ((x == 0 && y == 0 && w >= 1920 && h >= 1080)) || printf 'rectangle %d,%d %d,%d' "$x" "$y" $((x + w - 1)) $((y + h - 1))
}

# Start a new part? $1 the area being recorded, $2 the one seen last time, $3 now (W H X Y). Only once a new area is seen
# twice in a row: one dark slide breaks the share into pieces and looks like no share for a moment.
split() {
  if ! same_area "$1" "$3" && same_area "$2" "$3"; then echo yes; else echo no; fi
}
same_area() { # within 8 px on each number
  local -a a b
  read -r -a a <<<"$1"
  read -r -a b <<<"$2"
  local i d
  for i in 0 1 2 3; do
    d=$((a[i] - b[i]))
    ((d <= 8 && d >= -8)) || return 1
  done
}

# The words OCR reads on Zoom's own parts of a screenshot (lower case, one line): the shared screen (W H X Y) blanked.
ocr_text() {
  local img=$1 draw
  draw=$(mask_draw "$2")
  if [[ -n $draw ]]; then magick "$img" -fill black -draw "$draw" png:- | tesseract stdin - 2>/dev/null
  else tesseract "$img" - 2>/dev/null; fi | tr '[:upper:]\n' '[:lower:] '
}

# --- the class -------------------------------------------------------------------------------------------------------

epoch() { TZ=$CLASS_TZ date -d "$1 $2" +%s; } # a local date and HH:MM as seconds since 1970

# D8: the end time + 30 minutes, or 3 hours after the start when no end time is known.
leave_at() {
  if [[ -n ${3:-} ]]; then
    local end
    end=$(epoch "$1" "$3")
    ((end < $(epoch "$1" "$2"))) && end=$((end + 86400)) # shortcut: a class past midnight, if one ever is
    echo $((end + 30 * 60))
  else echo $(($(epoch "$1" "$2") + 180 * 60)); fi
}
give_up_at() { echo $(($(epoch "$1" "$2") + 20 * 60)); } # D8: the waiting room or a host who hasn't started

gave_up_reason() { # $1: the last state seen before giving up (D8)
  case $1 in
    waiting_room) echo "not let in from the waiting room" ;;
    host_not_started) echo "the host didn't start the meeting" ;;
    *) echo "couldn't join the meeting" ;;
  esac
}

urlencode() { # byte by byte, so a non-ASCII name goes as its UTF-8 bytes (the image's locale would give code points)
  local LC_ALL=C s=$1 out="" c i
  for ((i = 0; i < ${#s}; i++)); do
    c=${s:i:1}
    case $c in [a-zA-Z0-9.~_-]) out+=$c ;; *) out+=$(printf '%%%02X' "'$c") ;; esac
  done
  printf '%s' "$out"
}

# https://<sub>.zoom.us/j/<id>?pwd=<pwd> -> zoommtg://zoom.us/join?action=join&confno=<id>&pwd=<pwd>&uname=<name> (#125)
# As lenient as the app's ZoomLink, which stores the link as typed: no #fragment, any case before the path, any port.
zoom_url() {
  local link=${1%%#*} name=$2 head re='^https://([a-z0-9-]+\.)*zoom\.us(:[0-9]+)?/j/([0-9]{9,11})/?(\?(.*))?$'
  head=${link%%/j/*}
  link=${head,,}${link:${#head}}
  [[ $link =~ $re ]] || { echo "not a Zoom meeting link" >&2; return 1; }
  local id=${BASH_REMATCH[3]} query=${BASH_REMATCH[5]} pwd="" kv
  for kv in ${query//&/ }; do [[ $kv == pwd=* ]] && pwd=${kv#pwd=}; done
  [[ $pwd =~ ^[A-Za-z0-9._%-]*$ ]] || { echo "unexpected characters in the passcode" >&2; return 1; }
  printf 'zoommtg://zoom.us/join?action=join&confno=%s%s&uname=%s' "$id" "${pwd:+&pwd=$pwd}" "$(urlencode "$name")"
}

# What may be logged of a zoommtg link: the meeting id's last two digits and whether it has a passcode.
mask_url() {
  local id pwd
  id=$(sed -E 's/.*confno=([0-9]+).*/\1/' <<<"$1")
  [[ $1 == *"&pwd="* ]] && pwd=yes || pwd=no
  printf 'meeting …%s (passcode: %s)' "${id: -2}" "$pwd"
}

# --- the app ---------------------------------------------------------------------------------------------------------

# api METHOD PATH [JSON]: prints the body, then the HTTP status on its own last line (000: no answer). The token goes to
# curl on stdin, so it is never on a command line.
api() {
  local out
  out=$(printf 'header = "Authorization: Bearer %s"\n' "$(<"$TOKEN_FILE")" |
    curl -sS -K - -X "$1" ${3:+-H 'content-type: application/json' --data-binary "$3"} --max-time 30 -w '\n%{http_code}' "$APP_URL$2" 2>/dev/null) ||
    out=$'\n000'
  printf '%s' "$out"
}

# report ID STATUS [ERROR|DRIVE_FILE_ID]: tells the app, retrying when it doesn't answer. done carries the Drive file id,
# failed its short reason (never the link).
report() {
  local id=$1 status=$2 body out code try
  case $status in
    done) body=$(jq -nc --arg f "$3" '{status: "done", driveFileId: $f}') ;;
    failed) body=$(jq -nc --arg e "$3" '{status: "failed", error: $e}') ;; # the recorder contract's name for the reason
    *) body=$(jq -nc --arg s "$status" '{status: $s}') ;;
  esac
  for try in 1 2 3 4 5; do
    out=$(api POST "/api/recorder/$id/status" "$body")
    code=${out##*$'\n'}
    [[ $code == 2* || $code == 4* ]] && break
    sleep $((RETRY_S * try))
  done
  log "status $status: $code"
  REPORT_CODE=$code
  [[ $code == 2* ]]
}

# --- the recording --------------------------------------------------------------------------------------------------

# join_parts DIR OUT: DIR's part-NNN.mp4 one after another into OUT. Parts of one size are copied as they are; when the
# share's area changed, each is fitted into the largest (scaled down, then padded) and encoded again as recorded (D11).
join_parts() {
  local dir=$1 out=$2 p w h first="" same=1 W=0 H=0 i fc=""
  local -a parts=() in=()
  for p in "$dir"/part-*.mp4; do
    IFS=x read -r w h < <(ffprobe -v error -select_streams v:0 -show_entries stream=width,height -of csv=p=0:s=x "$p" 2>/dev/null) || continue
    [[ -n $w ]] || continue # a part ffmpeg never got going
    parts+=("$p")
    first=${first:-"$w $h"}
    [[ "$w $h" == "$first" ]] || same=0
    ((w > W)) && W=$w
    ((h > H)) && H=$h
  done
  case ${#parts[@]} in
    0) return 1 ;;
    1) mv "${parts[0]}" "$out" ;;
    *)
      if ((same)); then
        printf "file '%s'\n" "${parts[@]}" >"$dir/parts.txt"
        ffmpeg -nostdin -loglevel error -y -f concat -safe 0 -i "$dir/parts.txt" -c copy -movflags +faststart "$out"
      else
        for i in "${!parts[@]}"; do
          in+=(-i "${parts[i]}")
          fc+="[$i:v]scale=$W:$H:force_original_aspect_ratio=decrease,pad=$W:$H:(ow-iw)/2:(oh-ih)/2,setsar=1[v$i];"
        done
        for i in "${!parts[@]}"; do fc+="[v$i][$i:a]"; done
        ffmpeg -nostdin -loglevel error -y "${in[@]}" -filter_complex "${fc}concat=n=${#parts[@]}:v=1:a=1[v][a]" -map '[v]' -map '[a]' \
          -c:v libx264 -preset veryfast -crf 23 -pix_fmt yuv420p -c:a aac -b:a 96k -movflags +faststart "$out"
      fi
      ;;
  esac
}

# --- Drive -----------------------------------------------------------------------------------------------------------

# drive_put URL FILE: a resumable upload in CHUNK pieces; prints the Drive file's id once Drive confirms it. After a lost
# chunk or a 5xx it asks Drive how much it has (Content-Range: bytes */size) and goes on from there.
drive_put() {
  local url=$1 f=$2 size off=0 end tries=0 ask=0 code range tmp
  size=$(stat -c %s "$f")
  tmp=$(mktemp -d)
  # shellcheck disable=SC2064 # tmp is fixed now
  trap "rm -rf '$tmp'" RETURN
  while :; do
    if ((ask)); then
      code=$(printf 'url = "%s"\n' "$url" | curl -sS -K - -X PUT -H "Content-Range: bytes */$size" -H 'Content-Length: 0' \
        --max-time 60 -D "$tmp/h" -o "$tmp/b" -w '%{http_code}' 2>/dev/null) || code=000
    else
      end=$((off + CHUNK < size ? off + CHUNK : size))
      code=$(printf 'url = "%s"\n' "$url" | curl -sS -K - -X PUT -H "Content-Range: bytes $off-$((end - 1))/$size" -H 'Content-Type: video/mp4' \
          --data-binary @<(tail -c +$((off + 1)) "$f" | head -c $((end - off))) --max-time 600 -D "$tmp/h" -o "$tmp/b" -w '%{http_code}' 2>/dev/null) || code=000
    fi
    case $code in
      200 | 201)
        jq -er '.id' "$tmp/b"
        return
        ;;
      308)
        range=$(tr -d '\r' <"$tmp/h" | awk -F'[=-]' 'tolower($0) ~ /^range: bytes=/ {print $3}')
        off=$((${range:--1} + 1)) ask=0 tries=0
        ;;
      000 | 429 | 5??)
        ((++tries > 6)) && { log "drive upload: no answer after $tries tries ($code)"; return 1; }
        sleep $((RETRY_S * tries))
        ask=1
        ;;
      *)
        log "drive upload: $code" # 404 or 410: the upload session has gone
        return 1
        ;;
    esac
  done
}

REASON_UPLOAD="couldn't upload the recording to Google Drive"
REASON_DRIVE="Google Drive isn't connected"

# The recording's name in Drive (D5), from /api/recorder/next's JSON: "<code> <yyyy-mm-dd> <hh-mm> <kind>.mp4", with no
# slash (the app refuses one, and a Course code may have it).
drive_name() { jq -r '"\(.courseCode) \(.date) \(.startTime | gsub(":"; "-")) \(.kind).mp4" | gsub("[/\\\\]"; "-")' <<<"$1"; }

# finish ID FILE NAME: uploading, the upload to the address the app gives, done with the Drive file id, then the local
# file is deleted (D11: only after Drive confirms). On failure the file stays and the class is reported failed.
finish() {
  local id=$1 f=$2 name=$3 out code url file_id ask try
  report "$id" uploading
  ask=$(jq -nc --arg n "$name" --argjson s "$(stat -c %s "$f")" '{name: $n, sizeBytes: $s, mimeType: "video/mp4"}')
  for try in 1 2 3 4 5 6; do # a 5xx: the app couldn't reach Google this time
    out=$(api POST "/api/recorder/$id/upload" "$ask")
    code=${out##*$'\n'}
    [[ $code == 000 || $code == 5* ]] || break
    sleep $((RETRY_S * try))
  done
  url=$(jq -r '.uploadUrl // empty' <<<"${out%$'\n'*}" 2>/dev/null)
  if [[ $code == 409 && ${out%$'\n'*} == *drive_not_connected* ]]; then
    log "upload address: Drive isn't connected"
    report "$id" failed "$REASON_DRIVE"
    return
  elif [[ $code != 200 || -z $url ]]; then
    log "upload address: $code"
  elif file_id=$(drive_put "$url" "$f") && [[ -n $file_id ]]; then
    if report "$id" "done" "$file_id"; then
      rm -f "$f"
      log "uploaded; local file deleted"
    else # the recording is in Drive: resend_done tells the app later
      echo "$file_id" >"$f.drive-file-id"
      log "uploaded as Drive file $file_id; done not taken yet, kept to send again"
    fi
    return
  fi
  report "$id" failed "$REASON_UPLOAD"
}

# resend_done DIR: done again for each recording in DIR/<class id>/ that is in Drive but the app didn't take, until the app
# takes it (then the recording goes) or says no, as once the class is no longer the recorder's (then it stays a week).
resend_done() {
  local f id
  for f in "$1"/*/*.drive-file-id; do
    [[ -e $f ]] || continue
    id=$(basename "$(dirname "$f")")
    report "$id" "done" "$(<"$f")"
    if [[ $REPORT_CODE == 2* ]]; then rm -rf "$(dirname "$f")"
    elif [[ $REPORT_CODE == 4* ]]; then log "class $id: the app refused done for Drive file $(<"$f")" && rm -f "$f"; fi
  done
}
