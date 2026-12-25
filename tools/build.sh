#!/bin/bash
# build.sh [target ...]  -- build hayboat binaries into dist/<target>/.
# Targets: linux-x64 linux-arm64 darwin-arm64 darwin-x64 (default: all four).
# Nothing is downloaded: packages come from .tools/bun-cache, ripgrep from vendor/ripgrep,
# and Bun's runtime for other platforms from .tools/bun-cache as well.
set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/env.sh"
VERSION="${HAYBOAT_VERSION:-$(cat "$HB_ROOT/VERSION")}"
TARGETS=("$@"); [ ${#TARGETS[@]} -gt 0 ] || TARGETS=(linux-x64 linux-arm64 darwin-arm64 darwin-x64)
cd "$HB_ROOT/hayboat"
bun install --offline --frozen-lockfile --os="*" --cpu="*" --libc="*" >/dev/null
cd packages/cli
for t in "${TARGETS[@]}"; do
  echo "== $t"
  OPENCODE_VERSION="$VERSION" OPENCODE_CHANNEL=latest OPENCODE_TARGET="$t" \
    bun run script/build.ts --skip-install --skip-web-ui --outdir="$HB_ROOT/dist/$t"
  # Bun leaves its own signature, now broken, on the Intel Mac program.
  [ "$t" != darwin-x64 ] || python3 "$HB_ROOT/tools/macos-sign.py" "$HB_ROOT/dist/$t/cli-$t/bin/hayboat"
  ls -la "$HB_ROOT/dist/$t"/*/bin/hayboat
done
