#!/usr/bin/env bash
# Signs a finished APK and proves that nothing else in it changed (#194): sign-apk.sh <built.apk> <signed.apk>
# Needs ANDROID_HOME, ANDROID_KEYSTORE_BASE64, ANDROID_KEYSTORE_PASSWORD, and CERT_SHA256: the certificate Google knows.
set -euo pipefail
built=$1 signed=$2 apksigner=$ANDROID_HOME/build-tools/37.0.0/apksigner
: "${ANDROID_KEYSTORE_BASE64:?is empty}" "${ANDROID_KEYSTORE_PASSWORD:?is empty}" "${CERT_SHA256:?is empty}"

key=$(mktemp /dev/shm/key.XXXXXX) # memory, not a disk; only this user can read it
trap 'rm -f "$key"' EXIT
printf %s "$ANDROID_KEYSTORE_BASE64" | base64 -d > "$key"
unset ANDROID_KEYSTORE_BASE64
# Android 13 and newer need only the v3 signature. v1 would add files to the APK, and v4 a file beside it.
"$apksigner" sign --ks "$key" --ks-type PKCS12 --ks-key-alias course-manager --ks-pass env:ANDROID_KEYSTORE_PASSWORD \
  --v1-signing-enabled false --v4-signing-enabled false --alignment-preserved true --out "$signed" "$built"
rm -f "$key"
unset ANDROID_KEYSTORE_PASSWORD

cert=$("$apksigner" verify --print-certs "$signed" | sed -n 's/^.*certificate SHA-256 digest: //p')
[[ "$cert" == "$(printf %s "$CERT_SHA256" | tr -d ': ' | tr A-F a-f)" ]] || { echo "Signed with another key: $cert" >&2; exit 1; }

# A signature goes between an APK's files and the list of them. Everything else must be the same bytes.
python3 -I - "$built" "$signed" <<'PY'
import struct, sys

def parts(path):
    apk = open(path, "rb").read()
    end = apk.rindex(b"PK\5\6")
    size, start = struct.unpack("<II", apk[end + 12:end + 20])
    files = start
    if apk[start - 16:start] == b"APK Sig Block 42":
        files = start - 8 - struct.unpack("<Q", apk[start - 24:start - 16])[0]
    return apk[:files], apk[start:end + 16] + apk[end + 20:]

(files, listed), (signed_files, signed_listed) = map(parts, sys.argv[1:])
padding = signed_files[len(files):]
if not (signed_files.startswith(files) and len(padding) < 4096 and not any(padding) and listed == signed_listed):
    sys.exit("The signed APK is not the one that was built")
PY
