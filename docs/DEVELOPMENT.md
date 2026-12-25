# Developing hayboat

hayboat is a coding agent for the terminal, built from OpenCode v2.6.5 for networks
where public hosts cannot be reached. This repository holds the source, everything the
build needs, and the scripts that test and package a release.

The user guide shipped with each release is `docs/USER_GUIDE.md`.

## Layout

| Path | Contents |
|---|---|
| `hayboat/` | The source: OpenCode v2.6.5 with hayboat's changes applied |
| `vendor/` | Files the build embeds or ships: ripgrep archives, tree-sitter grammars, licence texts |
| `tools/` | Build, test, acceptance, packaging and release scripts |
| `docs/` | User guide, this page and the release report |
| `VERSION` | The version stamped into the binary and the tarball names |
| `.tools/` | Not in git: Bun 1.4.4, its package cache, and the Bun runtimes for other targets |
| `dist/`, `work/` | Not in git: build output and test output |

`.tools/` is the one thing a rebuild needs that git does not hold (about 5.3 GB). It is
not published, so for now only the maintainer can reproduce the offline build. With it, the build downloads nothing; `tools/release.sh` proves
that on every run by building with all outside connections refused.

## Without the offline toolchain

To work on the source, install Bun 1.4.4 and let it download the packages:

    . tools/env.sh && cd hayboat && bun install --frozen-lockfile && cd ..
    tools/check.sh my-change

This is what CI does. See [MAINTAINING.md](MAINTAINING.md) for CI and repository settings.

## Commands

    tools/release.sh              # everything: tests, build, scans, acceptance, tarballs
    tools/check.sh <label>        # typecheck and test every package -> work/check/<label>/
    tools/build.sh [target ...]   # linux-x64 linux-arm64 darwin-arm64 darwin-x64 -> dist/<target>/
    tools/accept.sh <label>       # the fixture task on the linux-x64 binary, scripted model
    tools/accept.sh <label> real  # the same against the real model server (LLM=http://host:port)
    tools/scenarios.sh [name ...] # policy, dotenv, untrusted, allow, webfetch, long, long-prose, late,
                                  # servers, allow-live, dialogs, tui, grammars
    tools/scan-hosts.sh <binary>  # host names inside a binary against the reviewed list
    tools/macos-sign.py --check <binary>  # the ad-hoc signature of a macOS binary
    tools/package.sh              # dist/release/*.tar.gz and SHA256SUMS

Source `tools/env.sh` before running `bun` by hand. Do not edit the source while
`tools/check.sh` is running: the result would describe a tree that no longer exists.

Linux ARM64 and macOS binaries are built and scanned on the build workstation but cannot
be run there. Copy `tools/target-check.sh` to such a machine with the tarball and run it.

## What hayboat changes in OpenCode

- Hosted providers, sign-in flows, sharing, telemetry, web search, remote access and the
  self-updater's network code are removed.
- `packages/cli/src/netguard.ts`: the network policy. Every outbound connection made
  inside the process is checked against the user's allow-list.
- `packages/core/src/network-policy.ts`: the same check for work handed to `git`.
- `packages/tui/src/parsers-local.ts`: syntax grammars come from an archive inside the
  binary, not from GitHub.
- `packages/cli/src/model-server-check.ts`: says why no model was found.
- `packages/cli/src/user-config.ts`: edits model servers and allowed hosts in the user's
  config, for `models add|remove|servers`, `network list|allow|remove` and the interface's
  `/servers` and `/network` (`packages/tui/src/component/dialog-servers.tsx`,
  `dialog-network.tsx`).
- `packages/core/src/plugin/provider/servers.ts` and `openai-server.ts`: model servers
  under names the user chooses (`providers.<name>.server`), and any OpenAI-compatible
  server.
- The lean profile (`HAYBOAT_FULL=1` turns it off): short prompt, few tools, no
  background model calls, early compaction that accepts a plain-text summary.
- Own folders (`~/.config/hayboat`, …) and service port (49370).

To see every change, compare `hayboat/` with the OpenCode v2.6.5 tag.

## Adding a host name to the binary

`tools/scan-hosts.sh` fails the release when a binary names a host that is neither in the
Bun runtime nor in `tools/known-hosts.txt`. Find out why the name is there, remove it if
it is a contact, and otherwise add it to the list with the reason.

## Updating the grammars

`tools/vendor-treesitter.py` downloads every file named in
`hayboat/packages/tui/src/parsers-config.ts` into `vendor/tree-sitter/` and records its
hash. Run it on a machine with internet access when that list changes.
