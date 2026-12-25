#!/bin/sh
# target-check.sh <unpacked-release-folder> [model-server-url]
# A short check to run on each kind of target machine (Linux ARM64, a Mac, an older Linux), where the build
# workstation cannot run the binary itself. It needs no network beyond the model server and changes nothing
# outside a temporary folder. Send back what it prints.
set -u
dir=$(cd "${1:?unpacked release folder}" && pwd); url=${2:-}
t=$(mktemp -d); trap 'rm -rf "$t"' EXIT
export HOME="$t/home" XDG_CONFIG_HOME="$t/home/.config" XDG_DATA_HOME="$t/home/.local/share" XDG_CACHE_HOME="$t/home/.cache" XDG_STATE_HOME="$t/home/.local/state"
mkdir -p "$XDG_CONFIG_HOME/hayboat" "$t/work"
echo "machine: $(uname -srm)"
[ "$(uname -s)" = Darwin ] && { xattr -p com.apple.quarantine "$dir/hayboat" >/dev/null 2>&1 && echo "quarantined: yes (macOS may block it; see the README)"; echo "macOS: $(sw_vers -productVersion 2>/dev/null)"; codesign -dv "$dir/hayboat" 2>&1 | grep -E 'Signature|Identifier' ; }
if command -v sha256sum >/dev/null 2>&1; then sum="sha256sum"; else sum="shasum -a 256"; fi
echo "program: $(cd "$dir" && $sum hayboat)"
[ "$(uname -s)" = Darwin ] && { codesign --verify "$dir/hayboat" 2>&1 && echo "signature: matches the program"; }
command -v ldd >/dev/null 2>&1 && echo "libc: $(ldd --version 2>&1 | head -1)"
v=$("$dir/hayboat" --version 2>&1); echo "version: $v (exit $?)"
# Any kind of model server: the program asks the address what it is.
[ -n "$url" ] && { echo "model server:"; "$dir/hayboat" models add "$url" 2>&1 | head -4; "$dir/hayboat" models servers 2>&1; }
echo "allow-list:"; "$dir/hayboat" network allow check.invalid 2>&1 | head -1; "$dir/hayboat" network remove check.invalid 2>&1 | head -1
cd "$t/work" || exit 1
echo "models:"; "$dir/hayboat" --standalone models 2>&1 | tail -5
if [ -n "$url" ]; then
  printf 'def add(a, b):\n    return a - b\n' > calc.py
  echo "task:"; "$dir/hayboat" run --standalone --auto "calc.py has a bug in add(). Fix it, then run: python3 -c 'import calc; print(calc.add(2, 3))'" 2>&1 | tail -8
  echo "result of add(2, 3): $(python3 -c 'import calc; print(calc.add(2, 3))' 2>&1)  (expected 5)"
fi
echo "refused connections: $(cat "$XDG_DATA_HOME/hayboat/log/network-refused.log" 2>/dev/null | wc -l)"
echo "grammar files unpacked on first interactive start: $(find "$XDG_CACHE_HOME/hayboat/tree-sitter" -type f 2>/dev/null | wc -l)"
"$dir/hayboat" service stop >/dev/null 2>&1
