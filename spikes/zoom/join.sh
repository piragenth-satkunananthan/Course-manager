#!/bin/bash
# #125: open a Zoom meeting link in the official Zoom app on the container's desktop, under a display name.
#   join.sh "<https://<sub>.zoom.us/j/<id>?pwd=<pwd>>" "<name> (recorder)"
#   join.sh --self-check
# Never prints the link or the passcode. Run as the desktop user: docker exec -u abc zoomrec join.sh …
set -euo pipefail

urlencode() {
  local s=$1 out="" c i
  for ((i = 0; i < ${#s}; i++)); do
    c=${s:i:1}
    case $c in [a-zA-Z0-9.~_-]) out+=$c ;; *) out+=$(printf '%%%02X' "'$c") ;; esac
  done
  printf '%s' "$out"
}

# https://<sub>.zoom.us/j/<id>?pwd=<pwd> -> zoommtg://zoom.us/join?action=join&confno=<id>&pwd=<pwd>&uname=<name>
to_zoommtg() {
  local link=$1 name=$2 re='^https://([a-z0-9-]+\.)*zoom\.us/j/([0-9]{9,11})/?(\?(.*))?$'
  [[ $link =~ $re ]] || { echo "not a Zoom meeting link (https://….zoom.us/j/<id>)" >&2; return 1; }
  local id=${BASH_REMATCH[2]} query=${BASH_REMATCH[4]} pwd="" kv
  for kv in ${query//&/ }; do [[ $kv == pwd=* ]] && pwd=${kv#pwd=}; done
  # The passcode stays as the link encodes it; only characters outside Zoom's [A-Za-z0-9._-] are refused.
  [[ $pwd =~ ^[A-Za-z0-9._%-]*$ ]] || { echo "unexpected characters in the passcode" >&2; return 1; }
  printf 'zoommtg://zoom.us/join?action=join&confno=%s%s&uname=%s' "$id" "${pwd:+&pwd=$pwd}" "$(urlencode "$name")"
}

# What may be logged: the last two digits of the meeting id and whether a passcode is there.
mask() {
  local id pwd
  id=$(sed -E 's/.*confno=([0-9]+).*/\1/' <<<"$1")
  [[ $1 == *"&pwd="* ]] && pwd=yes || pwd=no
  printf 'meeting …%s (passcode: %s)' "${id: -2}" "$pwd"
}

self_check() {
  local u fail=0
  check() { if [[ $2 == "$3" ]]; then echo "ok   $1"; else echo "FAIL $1: got '$2'"; fail=1; fi; }
  u=$(to_zoommtg "https://us06web.zoom.us/j/12345678901?pwd=AbC.dEf1" "Test Student (recorder)")
  check "subdomain link with passcode" "$u" "zoommtg://zoom.us/join?action=join&confno=12345678901&pwd=AbC.dEf1&uname=Test%20Student%20%28recorder%29"
  u=$(to_zoommtg "https://zoom.us/j/987654321" "A")
  check "link without passcode" "$u" "zoommtg://zoom.us/join?action=join&confno=987654321&uname=A"
  u=$(to_zoommtg "https://zoom.us/j/987654321?from=addon&pwd=xyz" "A")
  check "passcode not first in the query" "$u" "zoommtg://zoom.us/join?action=join&confno=987654321&pwd=xyz&uname=A"
  check "not zoom.us" "$(to_zoommtg "https://zoom.us.evil.example/j/123456789" A 2>/dev/null || echo refused)" refused
  check "not a /j/ link" "$(to_zoommtg "https://zoom.us/w/123456789" A 2>/dev/null || echo refused)" refused
  check "passcode with shell characters" "$(to_zoommtg 'https://zoom.us/j/123456789?pwd=a;rm' A 2>/dev/null || echo refused)" refused
  u=$(to_zoommtg "https://us06web.zoom.us/j/12345678901?pwd=AbC.dEf1" "A")
  check "mask hides id and passcode" "$(mask "$u")" "meeting …01 (passcode: yes)"
  check "masked text has neither" "$(mask "$u" | grep -c -e AbC -e 12345678901)" 0
  return $fail
}

if [[ ${1:-} == --self-check ]]; then self_check; exit; fi
[[ $# -eq 2 ]] || { echo "usage: join.sh \"<zoom link>\" \"<name> (recorder)\" | join.sh --self-check" >&2; exit 2; }
url=$(to_zoommtg "$1" "$2")
pkill -x zoom && sleep 2 || true # one meeting at a time
echo "$(date -u +%FT%TZ) opening $(mask "$url") as \"$2\""
# Zoom's launcher output can echo the URL, so it goes nowhere.
nohup /opt/zoom/ZoomLauncher "$url" >/dev/null 2>&1 &
