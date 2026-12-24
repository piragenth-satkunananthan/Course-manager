#!/usr/bin/env bash
# Android installs only a higher version over the one on the phone (#194): fails unless <version> is above every release.
set -euo pipefail
# Checked before the arithmetic below: bash runs commands hidden in a number.
[[ "${1:-}" =~ ^[1-9][0-9]{0,8}$ ]] || { echo "Not a version number" >&2; exit 1; }
last=$(gh api --paginate "repos/$GITHUB_REPOSITORY/git/matching-refs/tags/android-" --jq '.[].ref' |
  sed -n 's|^refs/tags/android-\([1-9][0-9]\{0,8\}\)$|\1|p' | sort -n | tail -1)
(( $1 > ${last:-0} )) || { echo "Version $1 isn't above $last. Raise versionCode in android/app/build.gradle.kts." >&2; exit 1; }
