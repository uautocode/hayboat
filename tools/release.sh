#!/bin/bash
# release.sh [--skip-check] -- everything between the source and the release tarballs, stopping at the first failure:
#   1. typecheck and tests of every package (tools/check.sh)
#   2. build of all four targets with every outside connection refused, to prove the build downloads nothing
#   3. host-name scan of each binary (tools/scan-hosts.sh); signature check of the macOS ones (tools/macos-sign.py)
#   4. acceptance task and behaviour scenarios on the linux-x64 binary (tools/accept.sh, tools/scenarios.sh)
#   5. tarballs and checksums (tools/package.sh)
# The log of each step is kept under work/release/. Linux ARM64 and macOS binaries are built and scanned here but
# can only be run on their own machines: copy tools/target-check.sh there with the tarball.
set -uo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/env.sh"
L="$HB_ROOT/work/release"; rm -rf "$L"; mkdir -p "$L"
SO="$HB_ROOT/.tools/netblock.so"; [ -f "$SO" ] || gcc -shared -fPIC -O2 -o "$SO" "$HB_ROOT/tools/netblock.c" -ldl
step() { # step <name> <command ...>
  local name=$1; shift; printf '%-10s ' "$name"
  if "$@" > "$L/$name.log" 2>&1; then echo "ok   $(tail -1 "$L/$name.log" | cut -c1-110)"; else echo "FAILED (see $L/$name.log)"; tail -15 "$L/$name.log"; exit 1; fi
}
[ "${1:-}" = --skip-check ] || step check "$HB_ROOT/tools/check.sh" release all
build_offline() {
  rm -f "$L/build-blocked.txt"
  NETBLOCK_LOG="$L/build-blocked.txt" LD_PRELOAD="$SO" "$HB_ROOT/tools/build.sh" || return 1
  if [ -s "$L/build-blocked.txt" ]; then echo "the build tried to connect:"; sort -u "$L/build-blocked.txt"; return 1; fi
  echo "four targets built; no outside connection attempted"
}
step build build_offline
scan_all() {
  for t in linux-x64 linux-arm64 darwin-arm64 darwin-x64; do
    case $t in linux-x64) rt="$HB_ROOT/.tools/bun/bin/bun";; linux-arm64) rt="$BUN_INSTALL_CACHE_DIR/bun-linux-aarch64-v1.4.4";;
      darwin-arm64) rt="$BUN_INSTALL_CACHE_DIR/bun-darwin-aarch64-v1.4.4";; darwin-x64) rt="$BUN_INSTALL_CACHE_DIR/bun-darwin-x64-v1.4.4";; esac
    "$HB_ROOT/tools/scan-hosts.sh" "$HB_ROOT/dist/$t/cli-$t/bin/hayboat" "$rt" || return 1
  done
}
step hosts scan_all
signatures() {
  for t in darwin-arm64 darwin-x64; do
    python3 "$HB_ROOT/tools/macos-sign.py" --check "$HB_ROOT/dist/$t/cli-$t/bin/hayboat" || return 1
  done
}
step signatures signatures
step accept "$HB_ROOT/tools/accept.sh" release scripted
step scenarios "$HB_ROOT/tools/scenarios.sh"
step package "$HB_ROOT/tools/package.sh"
echo; cat "$HB_ROOT/dist/release/SHA256SUMS"
