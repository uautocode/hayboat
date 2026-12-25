#!/bin/bash
# check.sh <label> [typecheck|test|all] [pkg ...]
# Typecheck and test the packages the CLI depends on (or only those named). Results go to work/check/<label>/.
# summary.txt lists, per package, the exit codes, pass and fail counts, and the names of failing tests.
. "$(dirname "${BASH_SOURCE[0]}")/env.sh"
LABEL=${1:?label}; MODE=${2:-all}; shift; shift 2>/dev/null
OUT="$HB_ROOT/work/check/$LABEL"; mkdir -p "$OUT"; : > "$OUT/summary.txt"
# Tests must not see the user's own config, data or other tools' folders.
unset XDG_DATA_HOME XDG_CACHE_HOME XDG_CONFIG_HOME XDG_STATE_HOME
# Their home and temp folders must also sit outside every git repository, this one included: many tests make a
# folder and expect it to belong to no project.
T="${HB_TEST_TMP:-/tmp/hayboat-check-$(id -u)}"; chmod -R u+w "$T" 2>/dev/null; rm -rf "$T"; mkdir -p "$T/home" "$T/tmp"
export HOME="$T/home" TMPDIR="$T/tmp" BUN_TMPDIR="$T/tmp"
PKGS="${*:-util schema theme codemode http-recorder httpapi-codegen script protocol ai client plugin latex merman ui core simulation server tui cli}"
FAILED=0
for p in $PKGS; do
  d="$HB_ROOT/hayboat/packages/$p"; [ -d "$d" ] || continue; cd "$d" || exit 1
  if [ "$MODE" != test ] && grep -q '"typecheck"' package.json; then
    timeout 900 bun run typecheck > "$OUT/$p.typecheck.log" 2>&1; e=$?; [ $e = 0 ] || FAILED=1
    echo "$p typecheck exit=$e $(tail -1 "$OUT/$p.typecheck.log" | cut -c1-90)" >> "$OUT/summary.txt"
  fi
  if [ "$MODE" != typecheck ] && grep -q '"test"' package.json; then
    s=$(date +%s); timeout 2400 bun run test > "$OUT/$p.test.log" 2>&1; e=$?; [ $e = 0 ] || FAILED=1
    echo "$p test exit=$e $(( $(date +%s)-s ))s $(grep -E '^ *[0-9]+ (pass|fail)' "$OUT/$p.test.log" | tr '\n' ' ')" >> "$OUT/summary.txt"
    grep -E '^\(fail\)' "$OUT/$p.test.log" | sed 's/ \[[0-9.]*ms\]$//' | sort -u > "$OUT/$p.failed.txt"
    sed 's/^/    /' "$OUT/$p.failed.txt" >> "$OUT/summary.txt"
  fi
done
echo "DONE failed=$FAILED" >> "$OUT/summary.txt"
exit $FAILED
