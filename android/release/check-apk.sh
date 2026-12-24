#!/usr/bin/env bash
# What makes an APK one for the Student and not a test build (#194): check-apk.sh <apk>. Prints its version.
set -euo pipefail
apk=$(realpath "$1")
cd "$(dirname "$0")/.."
tools=$ANDROID_HOME/build-tools/37.0.0 name=dev.piragenth.coursemanager
fail() { echo "$apk: $1" >&2; exit 1; }

about=$("$tools/aapt2" dump badging "$apk")
manifest=$("$tools/aapt2" dump xmltree --file AndroidManifest.xml "$apk")
version=$(sed -nE "s/^package: name='${name//./\\.}' versionCode='([0-9]+)' .*/\1/p" <<<"$about")
[[ -n "$version" ]] || fail "it isn't $name"
[[ "$version" == "$(sed -nE 's/^ +versionCode = ([0-9]+)$/\1/p' app/build.gradle.kts)" ]] || fail "its version isn't the one in build.gradle.kts"
grep -q "^application-label:'Course-manager'$" <<<"$about" || fail "it has another name"
! grep -qE 'android:(debuggable|testOnly)\([^)]*\)=true' <<<"$manifest" || fail "it can be debugged"
grep -q 'android:usesCleartextTraffic([^)]*)=false' <<<"$manifest" || fail "it allows plain http"
! grep -q 'android:networkSecurityConfig(' <<<"$manifest" || fail "it has its own network rules"
grep -q 'android:allowBackup([^)]*)=false' <<<"$manifest" || fail "it can be backed up"
grep -q 'android:dataExtractionRules(' <<<"$manifest" || fail "it can be copied to another phone"
"$tools/zipalign" -c -P 16 4 "$apk" || fail "it isn't aligned"

# Firebase knows the two builds as two apps. With the wrong one, no reminder arrives.
id() { python3 -I -c 'import json, sys; print(*[c["client_info"]["mobilesdk_app_id"] for c in json.load(open("app/google-services.json"))["client"] if c["client_info"]["android_client_info"]["package_name"] == sys.argv[1]])' "$1"; }
has() { [[ "$(unzip -p "$apk" 'classes*.dex' | grep -acF "$1")" != 0 ]]; }
has "$(id "$name")" || fail "it doesn't have its own Firebase settings"
! has "$(id "$name.test")" || fail "it has the test build's Firebase settings"
echo "$version"
