#!/usr/bin/env sh
# Creates the Attachments container in Azurite (Microsoft's local Blob emulator) and the same CORS rule production
# has, for development, tests and CI (#57). Never run against Azure: the account below is Azurite's published one.
set -eu
ENDPOINT="${AZURITE_BLOB_ENDPOINT:-http://127.0.0.1:10010/devstoreaccount1}"
ORIGINS="${1:-http://localhost:3000 http://localhost:3100}"
CS="DefaultEndpointsProtocol=http;AccountName=devstoreaccount1;AccountKey=Eby8vdM02xNOcqFlqUwJPLlmEtlCDXJ1OUzFT50uSRZ6IFsuFq2UVErCz4I6tq/K1SZFPTOtr/KBHBeksoGMGw==;BlobEndpoint=$ENDPOINT;"
az storage container create --name attachments --connection-string "$CS" --public-access off -o none
az storage cors clear --services b --connection-string "$CS"
# shellcheck disable=SC2086
az storage cors add --services b --methods PUT --origins $ORIGINS --allowed-headers content-type x-ms-blob-type x-ms-version --max-age 3600 --connection-string "$CS"
echo "Azurite ready at $ENDPOINT"
