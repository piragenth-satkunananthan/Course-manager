#!/bin/bash
# The recorder (#127; from the #125 kit, D11 as changed 2026-12-20): print the area of a screenshot that holds Zoom's shared screen, as W H X Y (even
# numbers, for H.264). Zoom draws the share on a near-black background (srgb 5,5,5), so the share is the largest bright
# region that isn't the whole screen. If that region is under a quarter of the screen (nothing shared, or a mostly black
# slide that breaks into pieces), it prints the whole screen: recording too much beats cutting part of a slide off.
#   share-area.sh <screenshot.png>        share-area.sh --self-check
set -euo pipefail

area() {
  local img=$1 sw sh
  read -r sw sh < <(magick identify -format '%w %h\n' "png:$img") # png: whatever the file's first bytes say
  magick "png:$img" -alpha off -colorspace gray -threshold 4% -define connected-components:verbose=true \
    -define connected-components:area-threshold=400 -connected-components 8 null: |
    awk -v sw="$sw" -v sh="$sh" '
      $NF == "gray(255)" { split($2, g, /[x+]/)
        if (g[1] == sw && g[2] == sh) next  # the frame around everything, not a region on the screen
        if (g[1] * g[2] > best) { best = g[1] * g[2]; w = g[1]; h = g[2]; x = g[3]; y = g[4] } }
      END { if (best * 4 < sw * sh) { w = sw; h = sh; x = 0; y = 0 }
            printf "%d %d %d %d\n", w - w % 2, h - h % 2, x, y }'
}

if [[ ${1:-} == --self-check ]]; then
  t=$(mktemp -d); trap 'rm -rf "$t"' EXIT
  bg='srgb(5,5,5)'
  # Full-screen Zoom: two participant tiles on top, the share below with dark blocks inside it.
  magick -size 1920x1080 "xc:$bg" -fill 'srgb(31,32,34)' -draw 'rectangle 700,10 900,120' -draw 'rectangle 1000,10 1200,120' \
    -fill white -draw 'rectangle 300,140 1621,1079' -fill "$bg" -draw 'rectangle 400,300 900,500' "$t/share.png"
  a=$(area "$t/share.png"); [[ $a == "1322 940 300 140" ]] || { echo "FAIL: share: $a"; exit 1; }
  # Not full screen: the bright desktop around Zoom's window is one region the size of the screen, and is skipped.
  magick -size 1920x1080 xc:white -fill "$bg" -draw 'rectangle 40,40 1879,1039' -fill white -draw 'rectangle 300,140 1621,1001' "$t/window.png"
  a=$(area "$t/window.png"); [[ $a == "1322 862 300 140" ]] || { echo "FAIL: window: $a"; exit 1; }
  # Nothing shared: only tiles, so the whole screen.
  magick -size 1920x1080 "xc:$bg" -fill 'srgb(31,32,34)' -draw 'rectangle 700,400 900,520' "$t/tiles.png"
  a=$(area "$t/tiles.png"); [[ $a == "1920 1080 0 0" ]] || { echo "FAIL: tiles: $a"; exit 1; }
  echo "self-check ok"
  exit 0
fi
area "${1:?usage: share-area.sh <screenshot.png> | --self-check}"
