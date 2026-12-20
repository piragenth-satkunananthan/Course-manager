#!/bin/bash
# #125: every 2 s, list Zoom's windows, read the screen with OCR and name the state; on every change save a
# screenshot and a states.log line. Presses the two screens settings may not skip (#74): the video preview's Join
# (Return on the window found by its name, as in the spike) and "Join with Computer Audio" (found by its text).
#   docker exec -u abc zoomrec watch-state.sh [cycles]      (no cycles: until pkill -f watch-state.sh)
# The texts below are from the #74 spike where marked; the rest are assumptions the test confirms or corrects.
set -uo pipefail
cycles=${1:-0}
out=${OUT:-$HOME/rec}; mkdir -p "$out/shots"
img=$out/.screen.png

classify() { # $1: OCR text (lower case), $2: Zoom window titles
  local t=$1 w=$2
  if [[ -z $w ]]; then echo no_zoom_window
  elif [[ $t =~ (meeting\ has\ been\ ended|meeting\ has\ ended|ended\ by\ (the\ )?host) ]]; then echo ended_by_host # spike: "meeting has been ended"
  elif [[ $t =~ (removed\ you|been\ removed|removed\ from\ (the|this)\ meeting) ]]; then echo removed_by_host # spike: "removed you from the meeting"
  elif [[ $t =~ (waiting\ room|let\ you\ in|let\ them\ know\ you) ]]; then echo waiting_room # spike: "We've let them know you're here"
  elif [[ $t =~ (waiting\ for\ the\ host|host\ to\ start|not\ started|hasn.t\ started) ]]; then echo host_not_started
  # #125 test: OCR read the button as "join with computer audi"; the dialog's title is reliable.
  elif [[ $w == *"Choose one of the audio conference options"* || $t =~ join\ with\ computer ]]; then echo audio_prompt
  elif [[ $t =~ (turn\ off\ my\ video|video\ preview) ]]; then echo video_preview
  # #125 test: Zoom 7.2.5's meeting window is titled "Meeting", and its toolbar was below the 720 px screen.
  elif [[ "|$w|" == *"|Meeting|"* || $w == *"Zoom Meeting"* ]]; then echo in_meeting
  elif [[ $t =~ (join\ a\ meeting|sign\ in) ]]; then echo zoom_home
  else echo unknown
  fi
}

# Click the middle of the first place OCR found these words in a row, e.g. press "join with computer audio".
press_text() {
  local xy
  xy=$(awk -F'\t' -v want="$1" 'BEGIN {n = split(want, w, " ")}
    NR > 1 && $12 != "" {i++; word[i] = tolower($12); x[i] = $7; y[i] = $8; r[i] = $7 + $9; b[i] = $8 + $10}
    END {for (s = 1; s + n - 1 <= i; s++) {ok = 1; for (k = 1; k <= n; k++) if (word[s+k-1] != w[k]) ok = 0
      if (ok) {printf "%d %d", (x[s] + r[s+n-1]) / 2, (y[s] + b[s+n-1]) / 2; exit}}}' <<<"$tsv")
  [[ -n $xy ]] || return 1
  # shellcheck disable=SC2086 # two numbers
  xdotool mousemove $xy click 1
  echo "$(date -u +%T) pressed \"$1\" at $xy"
}

if [[ ${1:-} == --self-check ]]; then # OCR and press_text on a drawn button, no Zoom needed
  convert -size 1280x720 xc:white -pointsize 28 -fill black -annotate +400+300 'Join with Computer Audio' "$img"
  tsv=$(tesseract "$img" - tsv 2>/dev/null)
  xdotool() { echo "xdotool $*"; }
  press_text "join with" || { echo "FAIL: text not found"; exit 1; }
  # States from the #125 test's real OCR text and window titles.
  [[ $(classify "join with computer audi test speaker" "Zoom Workplace|Meeting|Choose one of the audio conference options") == audio_prompt ]] || { echo "FAIL: audio_prompt"; exit 1; }
  [[ $(classify "meeting signin course-manager (recorder)" "Zoom Workplace|Meeting") == in_meeting ]] || { echo "FAIL: in_meeting"; exit 1; }
  [[ $(classify "host has joined. we've let them know you're here" "Zoom Workplace|Meeting") == waiting_room ]] || { echo "FAIL: waiting_room"; exit 1; }
  [[ $(classify "join a meeting sign in" "Zoom Workplace") == zoom_home ]] || { echo "FAIL: zoom_home"; exit 1; }
  echo "self-check ok"
  exit 0
fi

last="" n=0
while :; do
  ts=$(date -u +%Y%m%dT%H%M%SZ)
  import -window root "$img" 2>/dev/null
  wins=$(wmctrl -lx 2>/dev/null | awk 'tolower($3) ~ /zoom/ {$1 = $2 = $3 = $4 = ""; sub(/^ +/, ""); print}' | paste -sd'|')
  tsv=$(tesseract "$img" - tsv 2>/dev/null)
  text=$(awk -F'\t' 'NR > 1 && $12 != "" {printf "%s ", tolower($12)}' <<<"$tsv")
  state=$(classify "$text" "$wins")
  if [[ $state != "$last" ]]; then
    shot=$ts-$state.png
    cp "$img" "$out/shots/$shot"
    printf '%s\t%s\t%s\t%s\n' "$ts" "$state" "$shot" "$wins" >>"$out/states.log"
    echo "$ts $state  windows: ${wins:-none}  shot: $shot"
    last=$state
  fi
  case $state in
    audio_prompt) press_text "join with" ;; # the button's last word OCRs as "audi"
    video_preview)
      win=$(xdotool search --onlyvisible --name "Zoom Meeting" 2>/dev/null | head -1)
      [[ -n $win ]] && xdotool windowactivate --sync "$win" key Return && echo "$(date -u +%T) pressed Join on the preview" ;;
  esac
  ((++n == cycles)) && break
  sleep 2
done
