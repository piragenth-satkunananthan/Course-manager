#!/bin/bash
# The recorder agent's logic (#127, spec #124 D4, D7, D8, D11; ADR-0008), apart from the desktop so it can be tested
# (tests/unit/recorder-agent.test.ts). agent.sh sources it. Never prints a Zoom link, its passcode, the recorder token or
# a Drive upload address.
# Runs as root, the only one that may read the token. Zoom runs as abc and meets content from strangers, so root never opens
# a path abc can write, and never itself parses what came from the desktop: see desk and reader.
# shellcheck disable=SC2034 # REASON_* are used by agent.sh

APP_URL=${RECORDER_APP_URL:-}
TOKEN_FILE=${RECORDER_TOKEN_FILE:-/run/secrets/recorder-token}
CHUNK=${RECORDER_CHUNK_BYTES:-8388608} # Drive wants multiples of 256 KiB
RETRY_S=${RECORDER_RETRY_S:-5}
BEAT_S=${RECORDER_BEAT_S:-25} # with a post's 30 s limit, still a report at least every 60 s (#129)
UPLOAD_PAUSES=${RECORDER_UPLOAD_PAUSES:-60 600 3600} # before each new try of a failed upload (#129)
MIN_FREE_KB=${RECORDER_MIN_FREE_KB:-10485760} # room for one class and its joined copy (3.5 h at 3 Mbit/s, twice)
DESK_S=${RECORDER_DESK_S:-15} # a desktop command's time limit
CLASS_TZ=Asia/Colombo # the app's one time zone (decision U2): /api/recorder/next gives local dates and times

# On the desktop, as its user, and never for long: a desktop that hangs (or that a taken-over Zoom freezes) mustn't hold the
# agent up while the heartbeat goes on (#129). timeout runs as root, so abc can't stop it. ZoomLauncher and ffmpeg run without.
desk() { HOME=/config timeout -k 2 "$DESK_S" s6-setuidgid abc "$@"; }
# Reads what came from the desktop (a screenshot, a part). As nobody, which owns no file and can't read the token, so a file
# made to take over ffmpeg or ImageMagick gets nothing. Not as abc, which could change what a program of its own says.
reader() { s6-setuidgid nobody "$@"; }
look_at() { timeout -k 2 30 s6-setuidgid nobody "$@"; } # one screenshot
# The files root opened for it, by descriptor: only an mp4, which can't make ffmpeg open anything else.
FROM_FD=(-f mp4 -protocol_whitelist fd)

log() { echo "$(date -u +%FT%TZ) $*"; }

# --- Zoom's state ----------------------------------------------------------------------------------------------------

# $1: OCR text of Zoom's own parts of the screen (lower case), $2: Zoom's window titles, |-separated. Titles first (#125:
# Zoom 7.2.5's meeting window is "Meeting", its audio dialog "Choose one of the audio conference options", the
# window after the host removes it "Leave meeting", and for 5 s after the host ends it "The host ended this meeting"); OCR only for what has no title of its own.
classify() {
  local t=$1 w="|$2|"
  if [[ $w == "||" ]]; then echo no_zoom_window
  elif [[ $w == *"|Leave meeting|"* ]]; then echo removed_by_host
  elif [[ $w == *"|The host ended this meeting|"* ]]; then echo ended_by_host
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

# may_record STATE LET_IN NOW SINCE BEGINS: may the recording start? Zoom's window has the same title in the waiting room
# and in the meeting, so a screen whose words aren't known, or not drawn yet, looks like the meeting: a test class was
# recorded from the waiting room on. Zoom shows its audio dialog only to someone it has let in, so that is the proof
# (LET_IN). Without it: once the class has begun and it has looked like the meeting for a minute (SINCE), as some waiting
# in the recording is better than a class lost.
may_record() { [[ $1 == in_meeting ]] && { [[ -n $2 ]] || (($3 >= $5 && $3 - $4 >= 60)); }; }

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
checked_area() { # what share-area.sh printed, or the whole screen: bash would run a command hidden in a "number"
  if [[ $1 =~ ^[0-9]{1,4}(\ [0-9]{1,4}){3}$ ]]; then echo "$1"; else echo "1920 1080 0 0"; fi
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

# A screenshot made ready for OCR on stdout: grey and twice the size, as Zoom's small text and its white-on-blue button are
# misread at their own size (#125's second test). $2: what to -draw on it first, if anything.
for_ocr() { look_at magick "png:$1" ${2:+-fill black -draw "$2"} -colorspace gray -resize 200% png:-; }

# The words OCR reads on Zoom's own parts of a screenshot (lower case, one line): the shared screen (W H X Y) blanked.
ocr_text() { for_ocr "$1" "$(mask_draw "$2")" | look_at tesseract stdin - 2>/dev/null | tr '[:upper:]\n' '[:lower:] '; }

# The middle, on the screen, of the first place OCR finds these words in a row on a screenshot: "X Y", or nothing.
find_text() {
  for_ocr "$1" | look_at tesseract stdin - tsv 2>/dev/null | awk -F'\t' -v want="$2" 'BEGIN {n = split(want, w, " ")}
    NR > 1 && $12 != "" {i++; word[i] = tolower($12); x[i] = $7; y[i] = $8; r[i] = $7 + $9; b[i] = $8 + $10}
    END {for (s = 1; s + n - 1 <= i; s++) {ok = 1; for (k = 1; k <= n; k++) if (word[s+k-1] != w[k]) ok = 0
      if (ok) {printf "%d %d", (x[s] + r[s+n-1]) / 4, (y[s] + b[s+n-1]) / 4; exit}}}'
}

# Zoom has gone when this returns: one that stays would be in the class after this one, and its window recorded as that one's.
leave_meeting() {
  pkill -x zoom || return 0
  for _ in {1..50}; do pgrep -x zoom >/dev/null || return 0; sleep 0.2; done
  log "Zoom didn't close: killing it"
  pkill -KILL -x zoom
  sleep 1
  return 0
}

# Waits for the desktop's screen and sound. One that has died or hangs doesn't come back by itself, so after a minute the
# service that runs both (and everything on the desktop) is started again.
ready_desktop() {
  local since=$SECONDS
  until desk xdpyinfo >/dev/null 2>&1 && desk pactl info >/dev/null 2>&1; do
    if ((SECONDS - since >= 60)); then
      log "the desktop's screen or sound doesn't answer: starting it again"
      s6-svc -r /run/service/svc-selkies
      since=$SECONDS
    fi
    sleep 2
  done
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
# curl on stdin, so it is never on a command line. --data-raw: a body that starts with @ is not a file to send. -q (first, here
# and in drive_put): no ~/.curlrc.
api() {
  local out
  out=$(printf 'header = "Authorization: Bearer %s"\n' "$(<"$TOKEN_FILE")" |
    curl -q -sS -K - -X "$1" ${3:+-H 'content-type: application/json' --data-raw "$3"} --max-time 30 -w '\n%{http_code}' "$APP_URL$2" 2>/dev/null) ||
    out=$'\n000'
  printf '%s' "$out"
}

# report ID BODY: a class's last status, sent again when the app doesn't answer. Sets REPORT_CODE and REPORT_ANSWER.
report() {
  local out try
  for try in 1 2 3 4 5; do
    out=$(api POST "/api/recorder/$1/status" "$2")
    REPORT_CODE=${out##*$'\n'} REPORT_ANSWER=${out%$'\n'*}
    [[ $REPORT_CODE == 2* || $REPORT_CODE == 4* ]] && break
    sleep $((RETRY_S * try))
  done
  log "status $(jq -r .status <<<"$2"): $REPORT_CODE"
}

# --- the heartbeat (#129) --------------------------------------------------------------------------------------------
# The current status, posted again by a process of its own, so it goes on while this one joins parts, uploads or waits.

BEAT="" BEAT_ID="" BEAT_STATUS="" # its process, and what it says
LOST=""                           # 1 once the app has answered 409: the class is no longer the recorder's

# set_status ID STATUS: the class's status from now on, until the next set_status or stop_beat.
set_status() {
  local code me=$BASHPID # taken here: in the background it would be the heartbeat's own
  stop_beat
  [[ -z $LOST ]] || return 1
  code=$(api POST "/api/recorder/$1/status" "{\"status\":\"$2\"}")
  code=${code##*$'\n'}
  log "status $2: $code"
  [[ $code == 409 ]] && { LOST=1; return 1; }
  BEAT_ID=$1 BEAT_STATUS=$2
  beat "$me" "$1" "$2" &
  BEAT=$!
}

beat() { # $1 the agent's process: when that has died, nobody is recording, so the app must hear nothing more
  local me=$BASHPID code
  trap 'exit 0' TERM # taken between commands, so never with a post still on its way
  while :; do
    sleep "$BEAT_S" >/dev/null 2>&1 &
    wait $!
    [[ $(awk '/^PPid:/ {print $2}' "/proc/$me/status") == "$1" ]] || exit 0
    code=$(api POST "/api/recorder/$2/status" "{\"status\":\"$3\"}")
    code=${code##*$'\n'}
    [[ $code == 409 ]] && exit 9
    [[ $code == 2* ]] || log "heartbeat: $code"
  done
}

# Returns once the heartbeat has ended and its last post is answered, so no older status can follow a last one.
stop_beat() {
  [[ -n $BEAT ]] || return 0
  kill -TERM "$BEAT" 2>/dev/null
  wait "$BEAT" 2>/dev/null
  (($? == 9)) && LOST=1
  BEAT=""
  return 0
}

ours() { # false once the class is no longer the recorder's; a heartbeat that ended for another reason starts again
  [[ -n $BEAT ]] && ! kill -0 "$BEAT" 2>/dev/null && { stop_beat; set_status "$BEAT_ID" "$BEAT_STATUS"; }
  [[ -z $LOST ]]
}

pause() { # $1 seconds, cut short (and false) when the class is no longer the recorder's
  local end=$((SECONDS + $1))
  while ours && ((SECONDS < end)); do sleep 1; done
  ours
}

# --- a class's folder ------------------------------------------------------------------------------------------------
# <REC_DIR>/<class id>/, which only root can open (agent.sh's state_dir), holds part-NNN.mp4, then class.mp4, and until the
# app has the class's last status:
#   unfinished   the recording's name in Drive. All a restarted agent needs; the link is never written down.
#   final.json   the last status, once there is one: sent again until the app answers it.

class_dir() { # REC_DIR ID: the class's folder; false for an id that isn't a plain name
  [[ $2 =~ ^[A-Za-z0-9-]{1,64}$ ]] && echo "$1/$2"
}

final_body() { # [REASON [DRIVE_FILE_ID [SECONDS]]]: done, or failed with a reason (never the link)
  jq -nc --arg e "${1:-}" --arg f "${2:-}" --arg s "${3:-}" '(if $e == "" then {status: "done"} else {status: "failed", error: $e} end)
    + (if $f == "" then {} else {driveFileId: $f} end) + (if $s == "" then {} else {durationSeconds: ($s | tonumber)} end)'
}

# send_final DIR BODY: the class's last status. Written down first, so neither a crash nor an app that is away loses it.
# False when Drive couldn't confirm the file it names: final.json stays, to be sent again or replaced.
send_final() {
  stop_beat
  [[ -z $LOST ]] || { give_back "$1"; return; }
  echo "$2" >"$1/final.tmp" && mv "$1/final.tmp" "$1/final.json"
  post_final "$1" "$2"
}

post_final() {
  local dir=$1 id
  id=$(basename "$dir")
  report "$id" "$2"
  [[ $2 == *driveFileId* && ($REPORT_CODE == 500 || $REPORT_CODE$REPORT_ANSWER == 409*drive_*) ]] && return 1
  case $REPORT_CODE in
    2*)
      if [[ $2 == *driveFileId* ]]; then rm -rf "$dir" && log "class $id: in Drive; local files deleted"
      else rm -f "$dir/unfinished" "$dir/final.json"; fi # its files stay a week for a look by hand
      ;;
    000 | 401 | 5*) log "class $id: last status not taken yet, kept to send again" ;;
    *) give_back "$dir" ;;
  esac
}

give_back() { # the class is no longer the recorder's: nothing more is sent, and its files stay a week
  stop_beat
  LOST=""
  rm -f "$1/unfinished" "$1/final.json"
  log "class $(basename "$1"): no longer the recorder's"
}

# resend_finals REC_DIR: each last status the app hasn't answered yet, again.
resend_finals() {
  local f dir
  for f in "$1"/*/final.json; do
    [[ -s $f ]] || continue
    dir=${f%/*}
    post_final "$dir" "$(<"$f")" || [[ $REPORT_CODE == 500 ]] || send_final "$dir" "$(final_body "$(drive_reason "$REPORT_ANSWER")")"
  done
}

# recover REC_DIR: a class an agent before this one didn't finish (it crashed, or the VM or container restarted). Never
# rejoined: what was saved goes to Drive and the class is failed. A class that has its last status isn't touched.
recover() {
  local f dir tries
  for f in "$1"/*/unfinished; do
    dir=${f%/*}
    [[ -e $f && ! -s $dir/final.json ]] || continue
    tries=$(cat "$dir/tries" 2>/dev/null)
    [[ $tries =~ ^[1-9][0-9]{0,3}$ ]] || tries=0
    tries=$((tries + 1))
    echo "$tries" >"$dir/tries"
    log "class $(basename "$dir"): not finished when the recorder stopped (try $tries)"
    if ((tries <= 3)); then finish "$dir" "$REASON_STOPPED"
    elif [[ -s $dir/class.mp4 ]]; then send_final "$dir" "$(final_body "$REASON_UPLOAD")" # it dies each time: enough
    else send_final "$dir" "$(final_body "$REASON_PARTS")"; fi
  done
}

# clean_up REC_DIR: a finished class's files stay a week for a look by hand, or less when the disk needs the room.
clean_up() {
  local dir
  find "$1" -mindepth 1 -maxdepth 1 -mtime +7 -exec rm -rf {} +
  while read -r _ dir; do
    (($(df --output=avail -k "$1" | tail -1) < MIN_FREE_KB)) || return 0
    [[ -e $dir/unfinished || -e $dir/final.json ]] && continue
    log "disk nearly full: deleting the kept files of class $(basename "$dir")"
    rm -rf "$dir"
  done < <(find "$1" -mindepth 1 -maxdepth 1 -type d -printf '%T@ %p\n' | sort -n)
}

# stop_leftovers PID_FILE: ends what an agent that died left running in this container (ffmpeg, an upload, a heartbeat):
# its process group, as s6 starts each service in its own. Then writes this agent's pid there for the next one. The file
# must be the container's own (/run, and recorder.service makes a new container each time), or the pid could be another's.
stop_leftovers() {
  local old
  old=$(cat "$1" 2>/dev/null)
  if [[ $old =~ ^[1-9][0-9]*$ && $old != "$$" ]] && kill -TERM -- "-$old" 2>/dev/null; then
    log "stopping what the last agent left running"
    for _ in {1..50}; do kill -0 -- "-$old" 2>/dev/null || break; sleep 0.2; done # ffmpeg finishes its part
    kill -KILL -- "-$old" 2>/dev/null
  fi
  echo "$$" >"$1"
}

# --- the recording --------------------------------------------------------------------------------------------------

# A fragmented mp4, each 2 s flushed to the file, so a part cut off by a crash still plays (a plain mp4 has no index until
# ffmpeg closes it, and without flush_packets ffmpeg keeps the first 256 KB to itself).
PART_FORMAT=(-movflags +empty_moov+default_base_moof -frag_duration 2000000 -flush_packets 1)

PARTLY="" # why the class is only partly recorded (one of REASON_*), when it is

# The Student's Smoothness and Picture quality, kept in the class's folder as "<fps> <crf>", so that parts joined after a
# crash are encoded as they were recorded. picture_args JSON: them from /api/recorder/next's JSON, with only the choices
# the app has (RECORDING_FPS and RECORDING_QUALITIES in src/shared/schemas/settings.ts): anything else is Standard.
picture_args() {
  jq -r '"\(if .fps == 25 then 25 else 15 end) \({small: 28, high: 18}[.quality | strings] // 23)"' <<<"$1" 2>/dev/null || echo "15 23"
}
picture() { # DIR: sets FPS and CRF
  FPS=15 CRF=23
  [[ $(cat "$1/picture" 2>/dev/null) =~ ^(15|25)\ (18|23|28)$ ]] && FPS=${BASH_REMATCH[1]} CRF=${BASH_REMATCH[2]}
  return 0
}

# start_part W H X Y: a new part of only that area, no pointer, FPS and CRF from picture, Zoom's sound (D11). Sets FF. With no sound to
# be had (PulseAudio has died) the picture is recorded alone, with silence, so that the parts still go together.
# ffmpeg, as abc, writes to a file root opened for it, so abc needs no folder in which it could swap a part or plant a link.
# s6-setuidgid and not desk: a function in the background would make FF a shell, and stop_part would miss ffmpeg.
start_part() {
  local w h x y sink sound FPS CRF
  read -r w h x y <<<"$1"
  picture "$DIR"
  PART=$((PART + 1))
  sink=$(desk pactl get-default-sink 2>/dev/null)
  sound=(-f pulse -i "$sink.monitor") # what the meeting sounds like
  [[ -n $sink ]] || { log "no sound to record"; PARTLY=$REASON_SOUND; sound=(-f lavfi -i anullsrc=r=48000:cl=stereo); }
  HOME=/config s6-setuidgid abc ffmpeg -nostdin -hide_banner -loglevel warning \
    -f x11grab -draw_mouse 0 -framerate "$FPS" -video_size "${w}x${h}" -i "$DISPLAY+$x,$y" "${sound[@]}" \
    -c:v libx264 -preset veryfast -crf "$CRF" -pix_fmt yuv420p -c:a aac -b:a 96k \
    "${PART_FORMAT[@]}" -f mp4 pipe:1 >"$DIR/$(printf 'part-%03d.mp4' "$PART")" 2>>"$DIR/ffmpeg.log" &
  FF=$!
  log "part $PART: ${w}x${h} at $x,$y, $FPS fps, CRF $CRF"
}

stop_part() { # ffmpeg finishes the part on TERM (and exits 255); one that hangs is killed, and the part still plays
  kill -TERM "$FF" 2>/dev/null
  for _ in {1..150}; do kill -0 "$FF" 2>/dev/null || break; sleep 0.2; done
  kill -KILL "$FF" 2>/dev/null
  wait "$FF" 2>/dev/null
  return 0
}

# silent, with FILE on stdin: its sound is nothing at all, as in the waiting room. Not one without sound that can be read.
silent() { reader ffmpeg -nostdin -hide_banner "${FROM_FD[@]}" -i fd: -vn -af volumedetect -f null - 2>&1 | grep -qE 'max_volume: -(9[0-9]|inf)'; }

drop_silent() { # DIR N: its parts before part N in which nothing was heard
  local p
  for p in "$1"/part-*.mp4; do
    [[ $p < "$1/$(printf 'part-%03d.mp4' "$2")" ]] && silent <"$p" && rm -f "$p" && log "dropped ${p##*/}: recorded before it was let in"
  done
  return 0
}

# join_parts DIR OUT: DIR's part-NNN.mp4 one after another into OUT. Parts of one size are copied as they are; when the
# share's area changed, each is fitted into the largest (scaled down, then padded) and encoded again as recorded (D11).
# OUT is a normal mp4, its index first. 2 when no part has any video. A subshell, so the files it opens close with it.
join_parts() (
  dir=$1 out=$2 first="" same=1 W=0 H=0 list="" fc="" av=""
  parts=() in=()
  picture "$dir"
  for p in "$dir"/part-*.mp4; do
    # Its size, only if it has a first video packet: a part ffmpeg never got going has none.
    read -r w h < <(reader ffprobe -v error "${FROM_FD[@]}" -select_streams v:0 -read_intervals '%+#1' -show_entries stream=width,height:packet=size -of json fd: 2>/dev/null <"$p" |
      jq -r 'select(.packets[0]) | .streams[0] | "\(.width) \(.height)"')
    [[ "$w $h" =~ ^[1-9][0-9]{0,4}\ [1-9][0-9]{0,4}$ ]] || continue
    exec {fd}<"$p"
    parts+=("$fd")
    first=${first:-"$w $h"}
    [[ "$w $h" == "$first" ]] || same=0
    ((w > W)) && W=$w
    ((h > H)) && H=$h
  done
  ((${#parts[@]})) || return 2
  # faststart opens the file a second time, by name: so it is nobody's own while it is written, in a folder nobody can't enter.
  : >"$out" && chown nobody "$out" && exec {to}<>"$out" || return 1
  if ((same)); then
    for fd in "${parts[@]}"; do list+="file 'fd:'"$'\n'"option fd $fd"$'\n'"option format_whitelist mp4"$'\n'; done
    reader ffmpeg -nostdin -loglevel error -y -f concat -safe 0 -protocol_whitelist pipe,fd -i pipe:0 \
      -c copy -movflags +faststart -f mp4 "/dev/fd/$to" <<<"$list"
  else
    for i in "${!parts[@]}"; do
      in+=("${FROM_FD[@]}" -fd "${parts[i]}" -i fd:)
      fc+="[$i:v]scale=$W:$H:force_original_aspect_ratio=decrease,pad=$W:$H:(ow-iw)/2:(oh-ih)/2,setsar=1[v$i];"
      av+="[v$i][$i:a]"
    done
    reader ffmpeg -nostdin -loglevel error -y "${in[@]}" -filter_complex "$fc${av}concat=n=${#parts[@]}:v=1:a=1[v][a]" -map '[v]' -map '[a]' \
      -c:v libx264 -preset veryfast -crf "$CRF" -pix_fmt yuv420p -c:a aac -b:a 96k -movflags +faststart -f mp4 "/dev/fd/$to"
  fi
  rc=$?
  pkill -KILL -u nobody 2>/dev/null # nothing a part started may go on writing to it
  ((rc == 0)) || return 1
  chown root:root "$out" && chmod 600 "$out"
)

# put_together DIR: DIR/class.mp4 from its parts, which then go. A class.mp4 that is there is whole, whenever a crash came.
put_together() {
  local dir=$1 rc
  if [[ ! -s $dir/class.mp4 ]]; then
    join_parts "$dir" "$dir/joining.mp4" || { rc=$?; rm -f "$dir/joining.mp4"; return $rc; }
    sync "$dir/joining.mp4" && mv "$dir/joining.mp4" "$dir/class.mp4" || return 1
  fi
  rm -f "$dir"/part-*.mp4
}

# --- Drive -----------------------------------------------------------------------------------------------------------

# drive_put URL FILE: a resumable upload in CHUNK pieces; prints the Drive file's id once Drive confirms it. After a lost
# chunk or a 5xx it asks Drive how much it has (Content-Range: bytes */size) and goes on from there. 2: Drive is full.
drive_put() {
  local url=$1 f=$2 size off=0 end tries=0 ask=0 code range tmp
  size=$(stat -c %s "$f")
  tmp=$(mktemp -d)
  # shellcheck disable=SC2064 # tmp is fixed now
  trap "rm -rf '$tmp'" RETURN
  while :; do
    if ((ask)); then
      code=$(printf 'url = "%s"\n' "$url" | curl -q -sS -K - -X PUT -H "Content-Range: bytes */$size" -H 'Content-Length: 0' \
        --max-time 60 -D "$tmp/h" -o "$tmp/b" -w '%{http_code}' 2>/dev/null) || code=000
    else
      end=$((off + CHUNK < size ? off + CHUNK : size))
      code=$(printf 'url = "%s"\n' "$url" | curl -q -sS -K - -X PUT -H "Content-Range: bytes $off-$((end - 1))/$size" -H 'Content-Type: video/mp4' \
          --data-binary @<(tail -c +$((off + 1)) "$f" | head -c $((end - off))) --max-time 600 -D "$tmp/h" -o "$tmp/b" -w '%{http_code}' 2>/dev/null) || code=000
    fi
    case $code in
      200 | 201)
        jq -er '.id' "$tmp/b"
        return
        ;;
      308)
        range=$(tr -d '\r' <"$tmp/h" | awk -F'[=-]' 'tolower($0) ~ /^range: bytes=/ {print $3}')
        [[ $range =~ ^(0|[1-9][0-9]{0,14})$ ]] || range=-1 # none: it has nothing yet
        off=$((range + 1)) ask=0 tries=0
        ;;
      000 | 429 | 5??)
        ((++tries > 6)) && { log "drive upload: no answer after $tries tries ($code)" >&2; return 1; }
        sleep $((RETRY_S * tries))
        ask=1
        ;;
      *)
        log "drive upload: $code" >&2 # stdout is the file's id. 404 or 410: the upload session has gone
        grep -qs storageQuotaExceeded "$tmp/b" && return 2
        return 1
        ;;
    esac
  done
}

REASON_UPLOAD="couldn't upload the recording to Google Drive"
REASON_FULL="Google Drive is full"
REASON_DRIVE="Google Drive isn't connected"
REASON_PARTS="the recording couldn't be put together"
REASON_STOPPED="the recorder stopped during the class; what was recorded is in Drive"
REASON_ZOOM="Zoom stopped during the class; what was recorded is in Drive"
REASON_SOUND="the sound stopped during the class; what was recorded is in Drive"
REASON_GAP="the recording stopped during the class; what was recorded is in Drive"

drive_reason() { # $1: the app's answer about Drive
  case $1 in
    *drive_full*) echo "$REASON_FULL" ;;
    *drive_not_connected*) echo "$REASON_DRIVE" ;;
    *) echo "$REASON_UPLOAD" ;;
  esac
}

# The recording's name in Drive (D5), from /api/recorder/next's JSON: "<code> <yyyy-mm-dd> <hh-mm> <kind>.mp4", with no
# slash (the app refuses one, and a Course code may have it).
drive_name() { jq -r '"\(.courseCode) \(.date) \(.startTime | gsub(":"; "-")) \(.kind).mp4" | gsub("[/\\\\]"; "-")' <<<"$1"; }

# finish DIR [REASON]: uploading, the parts put together, the upload to the address the app gives, then done with the Drive
# file id (failed with REASON and the file id when only a part was recorded), and the files are deleted (D11: only after
# Drive confirms). A failed upload is tried again with a new address after each of UPLOAD_PAUSES, then it is failed.
finish() {
  local dir=$1 why=${2:-} f=$1/class.mp4 id name ask out code url reason file_id="" secs gap
  id=$(basename "$dir") name=$(<"$dir/unfinished")
  set_status "$id" uploading || { give_back "$dir"; return; }
  put_together "$dir"
  case $?${why:+ partly} in
    0*) ;;
    "2 partly") send_final "$dir" "$(final_body "${why%%;*} and nothing was saved")"; return ;;
    *) send_final "$dir" "$(final_body "$REASON_PARTS")"; return ;; # the parts stay for a look
  esac
  secs=$(reader ffprobe -v error "${FROM_FD[@]}" -show_entries format=duration -of csv=p=0 fd: 2>/dev/null <"$f")
  secs=${secs%.*}
  [[ $secs =~ ^[1-9][0-9]{0,4}$ ]] || secs=""
  ask=$(jq -nc --arg n "$name" --argjson s "$(stat -c %s "$f")" '{name: $n, sizeBytes: $s, mimeType: "video/mp4"}')
  for gap in 0 $UPLOAD_PAUSES; do
    ((gap)) && log "trying again in $gap s"
    [[ -n $BEAT ]] || set_status "$id" uploading # stopped for a last status that Drive couldn't confirm
    pause "$gap" || { give_back "$dir"; return; }
    if [[ -z $file_id ]]; then
      out=$(api POST "/api/recorder/$id/upload" "$ask")
      code=${out##*$'\n'} out=${out%$'\n'*}
      [[ $code == 409 && $out != *drive_* ]] && { give_back "$dir"; return; }
      url=$(jq -r '.uploadUrl // empty' <<<"$out" 2>/dev/null)
      if [[ $code != 200 || -z $url ]]; then
        reason=$(drive_reason "$out")
        log "upload address: $code ($reason)"
        continue
      fi
      file_id=$(drive_put "$url" "$f") || {
        (($? == 2)) && reason=$REASON_FULL || reason=$REASON_UPLOAD
        file_id=""
        continue
      }
    fi
    send_final "$dir" "$(final_body "$why" "$file_id" "$secs")" && return
    reason=$(drive_reason "$REPORT_ANSWER")
  done
  send_final "$dir" "$(final_body "$reason")"
}
