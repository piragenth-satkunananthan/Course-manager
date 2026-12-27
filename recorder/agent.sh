#!/bin/bash
# The recorder agent (#127, spec #124 D4, D7, D8, D11; ADR-0008). Runs as root in the recorder container (it alone reads
# the root-only token file) and runs everything on the desktop as the desktop user, abc. Asks the app for its next class
# every 30 s; for each: joins Zoom under the name chosen in Settings, waits to be let in, records Zoom's shared screen in parts (a
# new part when the share's area changes), leaves per D8, joins the parts, uploads to Drive and reports each status, again
# every 25 s until the next (#129). When it starts it first finishes a class an agent before it left (lib.sh's recover).
#   agent.sh                 the service (svc-recorder runs it)
#   agent.sh --self-check    the checks that need ImageMagick, Tesseract and ffmpeg (run when the image is built)
set -uo pipefail
HERE=$(dirname "$(readlink -f "$0")")
# shellcheck source=SCRIPTDIR/lib.sh
. "$HERE/lib.sh"

REC_DIR=${RECORDER_DIR:-/var/lib/recorder}
SHOT=/run/recorder-screen.png
# root's own home, not the image's HOME=/config: that is abc's, and curl, jq and ImageMagick read settings from their HOME.
export DISPLAY=${DISPLAY:-:1} HOME=/root
REASON_LINK="the class's Zoom link couldn't be opened"
REASON_ENDED="the meeting ended before the recorder was let in"
REASON_FFMPEG="the recording couldn't start"

state_dir() { install -d -o root -g root -m 700 "$REC_DIR"; } # nothing in it is reached by abc or nobody

can_sudo() { [[ -u /usr/bin/sudo ]] || desk sudo -n true 2>/dev/null; }

titles() { desk wmctrl -lx 2>/dev/null | awk 'tolower($3) ~ /zoom/ {$1 = $2 = $3 = $4 = ""; sub(/^ +/, ""); print}' | paste -sd'|'; }

screenshot() { # sets AREA, the shared screen's W H X Y (the whole screen when nothing is shared)
  AREA=""
  desk import -window root png:- 2>/dev/null >"$SHOT.new" && mv "$SHOT.new" "$SHOT" && AREA=$(look_at "$HERE/share-area.sh" "$SHOT")
  AREA=$(checked_area "$AREA")
}

look() { # sets AREA, TEXT (Zoom's own words: OCR with the share blanked) and TITLES
  screenshot
  TEXT=$(ocr_text "$SHOT" "$AREA")
  TITLES=$(titles)
}

# Zoom's audio dialog: until its button is pressed the recorder isn't in the meeting, so a class would be lost. By its text
# ("join with": its last word was read as "audi" in #125) and by its place in the dialog in turn, so that neither a misread
# button nor the same words on the shared screen can hold it up. The place is from #125's second test (Zoom 7.2.5).
AUDIO_TRIES=0
press_audio() {
  local xy win w h
  if ((AUDIO_TRIES++ % 2 == 0)) && xy=$(find_text "$SHOT" "join with") && [[ -n $xy ]]; then
    # shellcheck disable=SC2086 # two numbers
    desk xdotool mousemove $xy click 1 && log "pressed the audio button by its text"
    return
  fi
  win=$(desk xdotool search --onlyvisible --name "^Choose one of the audio conference options$" 2>/dev/null | head -1)
  read -r w h < <(desk xdotool getwindowgeometry --shell "$win" 2>/dev/null | awk -F= '$1 == "WIDTH" {w = $2} $1 == "HEIGHT" {h = $2} END {print w, h}')
  [[ $win =~ ^[0-9]+$ && $w =~ ^[0-9]{1,4}$ && $h =~ ^[0-9]{1,4}$ ]] || return 1
  desk xdotool mousemove --window "$win" $((10#$w / 2)) $((10#$h * 41 / 100)) click 1 && log "pressed the audio button by its place"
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
  HOME=/config s6-setuidgid abc nohup /opt/zoom/ZoomLauncher "$url" >/dev/null 2>&1 &
}

fullscreen() { desk wmctrl -F -r Meeting -b add,fullscreen 2>/dev/null; } # through the window manager, as in #125

fail() { send_final "$DIR" "$(final_body "$1")"; } # this class failed, with nothing in Drive

# One class, from /api/recorder/next's JSON.
record_class() {
  local j=$1 id date start end leave give_up begins state last="" waited="" let_in="" since="" away=0 dead=0 now next cur prev
  id=$(jq -r .id <<<"$j")
  DIR=$(class_dir "$REC_DIR" "$id") || { log "the app gave a class whose id can't name a folder"; sleep 60; return; }
  date=$(jq -r .date <<<"$j")
  start=$(jq -r .startTime <<<"$j")
  end=$(jq -r '.endTime // empty' <<<"$j")
  leave=$(leave_at "$date" "$start" "$end")
  give_up=$(give_up_at "$date" "$start")
  begins=$(epoch "$date" "$start")
  PART=0 PARTLY=""
  mkdir -p "$DIR"
  picture_args "$j" >"$DIR/picture"
  drive_name "$j" >"$DIR/unfinished" && sync "$DIR/unfinished"
  log "class $id: leaving by $(date -u -d "@$leave" +%FT%TZ)"
  set_status "$id" starting || { give_back "$DIR"; return; }
  join_meeting "$(jq -r .link <<<"$j")" "$(jq -r .joinAs <<<"$j")" || { fail "$REASON_LINK"; return; }

  # Until it is in the meeting: the screens settings don't skip are pressed (#125), the waiting room is reported once.
  while :; do
    ours || { leave_meeting; give_back "$DIR"; return; }
    now=$(date +%s)
    if ((now >= give_up || now >= leave)); then
      leave_meeting
      fail "$(gave_up_reason "$last")"
      return
    fi
    # Full screen as soon as there is a meeting window: a share then sits on Zoom's black and is blanked for OCR, while a
    # waiting room fills the screen and is read whole (share-area.sh skips a region the size of the screen).
    fullscreen
    look
    state=$(classify "$TEXT" "$TITLES")
    [[ $state != "$last" ]] && log "state: $state"
    last=$state
    [[ $state == in_meeting ]] && since=${since:-$now} || since=""
    may_record "$state" "$let_in" "$now" "$since" "$begins" && break
    case $state in
      audio_prompt) let_in=1; press_audio ;;
      video_preview) press_preview ;;
      waiting_room | host_not_started) [[ -n $waited ]] || { set_status "$id" waiting_room; waited=1; } ;;
      # #125: a host who ends the meeting while the recorder waits sends Zoom back to its home screen with no message.
      ended_by_host | removed_by_host | zoom_home)
        if [[ $state != zoom_home || -n $waited ]]; then
          leave_meeting
          fail "$REASON_ENDED"
          return
        fi
        ;;
    esac
    sleep 3
  done

  [[ -n $let_in ]] || log "recording without having seen the audio dialog"
  fullscreen
  sleep 3
  screenshot
  start_part "$AREA"
  cur=$AREA prev=$AREA
  sleep 3
  if ! kill -0 "$FF" 2>/dev/null; then
    leave_meeting
    fail "$REASON_FFMPEG"
    return
  fi
  set_status "$id" recording

  # While recording, only window titles say whether it is still in the meeting: OCR would read the shared screen too.
  next=$(($(date +%s) + 30))
  while :; do
    sleep 5
    ours || break
    now=$(date +%s)
    ((now >= leave)) && { log "the class's end + 30 minutes (D8)"; break; }
    state=$(classify "" "$(titles)")
    case $state in
      in_meeting) away=0 ;;
      audio_prompt)
        screenshot && press_audio
        if [[ -z $let_in ]]; then # only now let in: what was recorded so far was the waiting
          let_in=1
          stop_part && start_part "$cur"
          drop_silent "$DIR" "$PART"
        fi
        ;;
      removed_by_host) log "removed by the host" && break ;;
      *)
        if ((++away >= 2)); then
          log "the meeting window has gone ($state)"
          [[ $state == no_zoom_window ]] && PARTLY=$REASON_ZOOM # a meeting that ended leaves Zoom's own window (#125)
          break
        fi
        ;;
    esac
    if kill -0 "$FF" 2>/dev/null; then
      dead=0
    else
      log "ffmpeg stopped: a new part"
      ((++dead >= 3)) && PARTLY=$REASON_GAP # not one short gap: nothing is being recorded
      start_part "$cur"
    fi
    if ((now >= next)); then # the share's area again: a new part when it has changed
      next=$((now + 30))
      desk pactl info >/dev/null 2>&1 || PARTLY=${PARTLY:-$REASON_SOUND} # ffmpeg goes on with the picture only
      fullscreen
      screenshot
      [[ $(split "$cur" "$prev" "$AREA") == yes ]] && stop_part && start_part "$AREA" && cur=$AREA
      prev=$AREA
    fi
  done
  stop_part
  leave_meeting
  rm -f "$SHOT"

  [[ -z $LOST ]] || { give_back "$DIR"; return; }
  finish "$DIR" "$PARTLY"
}

self_check() {
  local t shot=$SHOT.check # beside the real one, where nobody can read it
  t=$(mktemp -d)
  # shellcheck disable=SC2064 # both are fixed now
  trap "rm -rf '$t' '$shot'" RETURN
  "$HERE/share-area.sh" --self-check || return 1
  # #125's false waiting_room: Zoom's toolbar on its dark background, and a shared slide that says "waiting room".
  magick -size 1920x1080 'xc:srgb(5,5,5)' -fill white -draw 'rectangle 300,140 1621,1000' \
    -fill black -pointsize 60 -annotate +500+500 'Our waiting room policy' \
    -fill white -pointsize 28 -annotate +860+1050 'Participants   Share   Leave' "png:$shot"
  local area text
  area=$(checked_area "$(reader "$HERE/share-area.sh" "$shot")")
  text=$(ocr_text "$shot" "$area")
  [[ $text == *participants* && $text != *waiting* ]] || { echo "FAIL: OCR read the share: $text"; return 1; }
  [[ $(classify "$text" "Zoom Workplace|Meeting") == in_meeting ]] || { echo "FAIL: not in_meeting"; return 1; }
  # #125's second test: Zoom's white-on-blue audio button and its small grey text, at their real size.
  magick -size 1920x1080 'xc:srgb(5,5,5)' -fill white -draw 'rectangle 675,353 1245,753' \
    -fill 'srgb(14,113,235)' -draw 'roundrectangle 854,502 1066,532 6,6' -font Noto-Sans-Bold -pointsize 13 \
    -fill white -annotate +874+522 'Join with Computer Audio' "png:$shot"
  text=$(find_text "$shot" "join with")
  [[ $text =~ ^(8[89]|9[0-2])[0-9]\ 5(0[2-9]|1[0-9]|2[0-9]|3[0-2])$ ]] || { echo "FAIL: the audio button: '$text'"; return 1; }
  magick -size 1920x1080 xc:white -font Noto-Sans-Regular -pointsize 12 -fill 'srgb(110,118,128)' \
    -annotate +560+273 'Waiting for the host to start the meeting.' "png:$shot"
  text=$(ocr_text "$shot" "0 0 0 0")
  [[ $(classify "$text" "Zoom Workplace") == host_not_started ]] || { echo "FAIL: not host_not_started: $text"; return 1; }
  # Two parts of different sizes into one file.
  for s in 640x360 320x240; do
    ffmpeg -nostdin -loglevel error -f lavfi -i "testsrc=size=$s:rate=15" -f lavfi -i sine -t 1 \
      -c:v libx264 -preset ultrafast -pix_fmt yuv420p -c:a aac "$t/part-00${s:0:1}.mp4" || return 1
  done
  if ! join_parts "$t" "$t/class.mp4" || [[ $(ffprobe -v error -show_entries stream=width -of csv=p=0 "$t/class.mp4" | head -1) != 640 ]]; then
    echo "FAIL: join_parts"; return 1
  fi
  # A part whose ffmpeg is killed mid-class still plays, with this image's ffmpeg (#129).
  mkdir "$t/cut"
  ffmpeg -nostdin -loglevel error -re -f lavfi -i testsrc=size=320x240:rate=15 -re -f lavfi -i sine \
    -c:v libx264 -preset veryfast -pix_fmt yuv420p -c:a aac "${PART_FORMAT[@]}" -f mp4 pipe:1 >"$t/cut/part-001.mp4" &
  FF=$!
  sleep 8
  kill -KILL "$FF"
  wait "$FF" 2>/dev/null
  if ! join_parts "$t/cut" "$t/cut/class.mp4" || ! ffmpeg -nostdin -v error -xerror -i "$t/cut/class.mp4" -f null -; then
    echo "FAIL: a part cut off can't be read"; return 1
  fi
  can_sudo && { echo "FAIL: the desktop user can use sudo"; return 1; }
  # What the agent trusts, tried by the real users: neither gets into its folder, and a finished file is root's alone.
  state_dir
  for s in desk reader; do
    "$s" true || { echo "FAIL: can't run as another user"; return 1; }
    if "$s" ls "$REC_DIR" 2>/dev/null || "$s" ln -s / "$REC_DIR/x" 2>/dev/null; then echo "FAIL: $s gets into $REC_DIR"; return 1; fi
  done
  [[ $(stat -c '%U %a' "$t/class.mp4") == "root 600" ]] || { echo "FAIL: class.mp4 isn't root's alone"; return 1; }
  # shellcheck disable=SC2016 # HOME is theirs
  [[ $HOME == /root && $(desk sh -c 'echo "$HOME"') == /config ]] || { echo "FAIL: HOME"; return 1; }
  # A part that is a playlist naming another file: that file isn't read.
  mkdir "$t/list"
  printf "ffconcat version 1.0\nfile '%s'\n" "$t/class.mp4" >"$t/list/part-001.mp4"
  join_parts "$t/list" "$t/list/class.mp4"
  (($? == 2)) || { echo "FAIL: a playlist was taken for a part"; return 1; }
  echo "agent self-check ok"
}

if [[ ${1:-} == --self-check ]]; then self_check; exit; fi

# Fail closed: the token is root-only, so the desktop user (Zoom) must not be able to become root.
can_sudo && { log "the desktop user can use sudo: refusing to run (see 40-no-sudo)"; exit 1; }
[[ $APP_URL == https://* && -r $TOKEN_FILE ]] || { log "RECORDER_APP_URL (https) and a readable RECORDER_TOKEN_FILE are needed"; exit 1; }
stop_leftovers /run/recorder-agent.pid
leave_meeting # never rejoined after a restart
state_dir
clean_up "$REC_DIR"
resend_finals "$REC_DIR"
recover "$REC_DIR"
log "recorder agent ready"
while :; do
  resend_finals "$REC_DIR"
  clean_up "$REC_DIR"
  ready_desktop # before a class is asked for, so none is taken that can't be recorded
  out=$(api GET /api/recorder/next)
  case ${out##*$'\n'} in
    200) record_class "${out%$'\n'*}" ;;
    204) sleep 30 ;;
    401) log "the app refused the recorder token" && sleep 300 ;;
    *) log "next class: ${out##*$'\n'}" && sleep 60 ;;
  esac
done
