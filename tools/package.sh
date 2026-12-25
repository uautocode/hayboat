#!/bin/bash
# package.sh [target ...] -- turn dist/<target> builds into release tarballs under dist/release/.
# Each tarball holds the binary, install.sh, the sample config, the user guide and every licence.
set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/env.sh"
VERSION="${HAYBOAT_VERSION:-$(cat "$HB_ROOT/VERSION")}"
TARGETS=("$@"); [ ${#TARGETS[@]} -gt 0 ] || TARGETS=(linux-x64 linux-arm64 darwin-arm64 darwin-x64)
OUT="$HB_ROOT/dist/release"; mkdir -p "$OUT"
python3 "$HB_ROOT/tools/licenses.py" "$OUT/THIRD_PARTY_LICENSES.txt" >/dev/null
for t in "${TARGETS[@]}"; do
  name="hayboat-$VERSION-$t"; d="$OUT/$name"; rm -rf "$d"; mkdir -p "$d/licenses"
  cp "$HB_ROOT/dist/$t/cli-$t/bin/hayboat" "$d/hayboat"
  cp "$HB_ROOT/tools/install.sh" "$HB_ROOT/tools/opencode.sample.jsonc" "$d/"
  cp "$HB_ROOT/docs/USER_GUIDE.md" "$d/README.md"
  cp "$HB_ROOT/LICENSE" "$HB_ROOT/NOTICE" "$d/"
  cp "$HB_ROOT/hayboat/LICENSE" "$d/LICENSE-OpenCode"
  cp -r "$HB_ROOT"/vendor/licenses/. "$d/licenses/"
  cp "$OUT/THIRD_PARTY_LICENSES.txt" "$d/"
  (cd "$d" && sha256sum hayboat > hayboat.sha256)
  chmod 755 "$d/hayboat" "$d/install.sh"
  # Fixed owner, order and times, so the same build gives the same tarball.
  tar --sort=name --owner=0 --group=0 --numeric-owner --mtime="@${SOURCE_DATE_EPOCH:-0}" -C "$OUT" -cf - "$name" | gzip -n -9 > "$OUT/$name.tar.gz"
  rm -rf "$d"
done
rm -f "$OUT/THIRD_PARTY_LICENSES.txt"
(cd "$OUT" && sha256sum hayboat-"$VERSION"-*.tar.gz > SHA256SUMS && cat SHA256SUMS && ls -la)
