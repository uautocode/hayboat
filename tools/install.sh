#!/bin/sh
# Installs hayboat for the current user. Run it from the unpacked release folder:  sh install.sh
# It copies the binary to ~/.local/bin (or the folder in PREFIX) and writes a starter config if there is none.
# It needs no network and no root.
# MODEL_SERVER=http://HOST:PORT sh install.sh  also adds that model server to the config.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
bindir=${PREFIX:-$HOME/.local}/bin
confdir=${XDG_CONFIG_HOME:-$HOME/.config}/hayboat
# The archive says what the program's checksum should be. This finds a damaged copy. It cannot show who made it: for
# that, compare the archive with SHA256SUMS on the release page before unpacking.
if [ -f "$here/hayboat.sha256" ]; then
  if command -v sha256sum >/dev/null 2>&1; then sum="sha256sum"; else sum="shasum -a 256"; fi
  (cd "$here" && $sum -c hayboat.sha256 >/dev/null 2>&1) || {
    echo "The program file does not match its checksum, or no checksum tool was found. Nothing was installed." >&2; exit 1; }
fi
mkdir -p "$bindir"
[ -d "$confdir" ] || (umask 077; mkdir -p "$confdir")
cp "$here/hayboat" "$bindir/hayboat"
chmod 755 "$bindir/hayboat"
# A Mac marks files that arrived through a browser or mail, and blocks those that Apple has not checked. This release
# is not signed with an Apple developer identity. Whether to trust it is the user's decision, so the mark stays.
blocked=
if [ "$(uname -s)" = Darwin ] && xattr -p com.apple.quarantine "$bindir/hayboat" >/dev/null 2>&1; then blocked=1; fi
if [ ! -e "$confdir/opencode.jsonc" ] && [ ! -e "$confdir/opencode.json" ]; then
  # The file can come to hold a server's key, and it decides which hosts are allowed.
  (umask 077; cp "$here/opencode.sample.jsonc" "$confdir/opencode.jsonc"); chmod 600 "$confdir/opencode.jsonc"
  echo "Wrote $confdir/opencode.jsonc"
else
  echo "Kept your existing config in $confdir."
  open=$(find "$confdir" -name 'opencode.json*' -type f \( -perm -0020 -o -perm -0002 -o -perm -0040 -o -perm -0004 \) 2>/dev/null)
  [ -z "$open" ] || echo "Other accounts may be able to open it. To keep it private:  chmod 600 $open"
fi
if [ -n "$blocked" ]; then
  echo "Installed to $bindir/hayboat"
  echo "macOS will block the program, because this release is not signed with an Apple developer identity."
  echo "First compare the archive's checksum with SHA256SUMS on the release page. If you then trust it, run it once and"
  echo "choose Open Anyway in System Settings > Privacy & Security."
  echo "After that, name your model server:  hayboat models add ${MODEL_SERVER:-http://HOST:PORT}"
  case ":$PATH:" in *":$bindir:"*) ;; *) echo "Add $bindir to your PATH to run it as 'hayboat'." ;; esac
  exit 0
fi
echo "Installed $("$bindir/hayboat" --version 2>/dev/null || echo hayboat) to $bindir/hayboat"
if [ -n "${MODEL_SERVER:-}" ]; then
  "$bindir/hayboat" models add "$MODEL_SERVER" || echo "The model server was not added. Add it later with: hayboat models add http://HOST:PORT"
elif ! grep -hv '^ *//' "$confdir"/opencode.json* 2>/dev/null | grep -q '"baseURL"'; then  # not the examples in comments
  echo "Next, name your model server:  hayboat models add http://HOST:PORT"
fi
case ":$PATH:" in *":$bindir:"*) ;; *) echo "Add $bindir to your PATH to run it as 'hayboat'." ;; esac
