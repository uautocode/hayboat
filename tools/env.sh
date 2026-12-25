# shellcheck shell=bash
# Source this before any bun command. Paths are relative to the repository, so the folder can be moved.
# Bun, its package cache and its temp files all stay under .tools/, off the small system disk.
HB_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
export HB_ROOT
export BUN_INSTALL="$HB_ROOT/.tools/bun"
export BUN_INSTALL_CACHE_DIR="$HB_ROOT/.tools/bun-cache"
export TMPDIR="$HB_ROOT/.tools/tmp"
export BUN_TMPDIR="$TMPDIR"
mkdir -p "$TMPDIR"
export PATH="$BUN_INSTALL/bin:$PATH"
# ripgrep for the test suites, unpacked once from the vendored archive.
if [ ! -x "$HB_ROOT/.tools/rg/rg" ]; then
  mkdir -p "$HB_ROOT/.tools/rg"
  tar -xzf "$HB_ROOT/vendor/ripgrep/ripgrep-16.0.0-x86_64-unknown-linux-musl.tar.gz" -C "$HB_ROOT/.tools/rg" --strip-components=1
fi
export PATH="$HB_ROOT/.tools/rg:$PATH"
