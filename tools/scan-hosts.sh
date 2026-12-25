#!/bin/bash
# scan-hosts.sh <binary> [bun-runtime] -- list host names written inside a built binary and fail on any that is
# neither in the plain Bun runtime for the same target nor in tools/known-hosts.txt.
# Also fails when the binary contains the path of the folder it was built in.
# The runtime defaults to the one Bun cached for the binary's target (or the build machine's own bun).
. "$(dirname "${BASH_SOURCE[0]}")/env.sh"
BIN=${1:?binary}
hosts() { grep -aoE '(https?|wss?)://[A-Za-z0-9][A-Za-z0-9.-]*\.[A-Za-z]{2,}' "$1" | sed -E 's#^[a-z]+://##' | tr 'A-Z' 'a-z' | sort -u; }
RUNTIME=${2:-$HB_ROOT/.tools/bun/bin/bun}
known=$(mktemp); { hosts "$RUNTIME"; grep -v '^#' "$HB_ROOT/tools/known-hosts.txt" | cut -f1; } | sort -u > "$known"
new=$(hosts "$BIN" | comm -23 - "$known"); rm -f "$known"
total=$(hosts "$BIN" | wc -l)
if grep -qaF "$HB_ROOT" "$BIN"; then echo "FAIL hosts $(basename "$(dirname "$(dirname "$BIN")")"): the build folder's path is inside the binary"; exit 1; fi
if [ -n "$new" ]; then echo "FAIL hosts $(basename "$(dirname "$(dirname "$BIN")")"): not reviewed: $(echo $new)"; exit 1; fi
echo "PASS hosts $(basename "$(dirname "$(dirname "$BIN")")"): $total names, all from the Bun runtime or the reviewed list"
