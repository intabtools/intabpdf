#!/usr/bin/env bash
# For trusted, locally built artifacts. Requires squashfs-tools.
# bash scripts/check-appimage.sh release/installers/intabpdf-2.4.0-linux-x64.AppImage
set -euo pipefail
image=$(realpath "${1:?Pass the locally built AppImage path}")
offset=$("$image" --appimage-offset)
[[ $offset =~ ^[0-9]+$ ]]
info=$(LC_ALL=C unsquashfs -offset "$offset" -s "$image")
desktop=$(unsquashfs -offset "$offset" -cat "$image" '*.desktop')
grep -E '^(Compression|Block size) ' <<<"$info"
grep -E '^(Exec|MimeType)=' <<<"$desktop"

failed=0
if [[ $(grep '^Exec=' <<<"$desktop") != 'Exec=AppRun %U' ]]; then
  echo 'Expected the PDF launcher without extra flags such as --no-sandbox' >&2
  failed=1
fi
if ! grep -Eq '^MimeType=([^;]+;)*application/pdf;' <<<"$desktop"; then
  echo 'Missing PDF MIME registration' >&2
  failed=1
fi
if ! grep -qx 'Compression gzip' <<<"$info" || ! grep -qx 'Block size 131072' <<<"$info"; then
  echo 'Unexpected compression or block size. Recheck mounted startup.' >&2
  failed=1
fi
exit "$failed"
