# hayboat

A coding agent for the terminal that works with your own model servers, and refuses every
connection you have not allowed.

It is built for networks where public hosts cannot or must not be reached. It works with
llama.cpp, Ollama, LM Studio, vLLM and other OpenAI-compatible servers.

> hayboat is a modified copy of [OpenCode](https://github.com/anomalyco/opencode)
> v2.6.5. It is **not affiliated with, endorsed by or supported by the OpenCode project**.

## What the network policy covers

| Connection | Covered? |
|---|---|
| Anything the hayboat process opens itself | Yes: refused unless you allowed the host |
| Shell commands the model runs, `git`, local MCP servers | **No: these are separate programs** |

**A project's own plugins and MCP servers are off** until you trust the project with
`hayboat trust add`. OpenCode loads them without asking. A trusted project's code can do
anything you can, including changing your allow-list.

Use a firewall for the second row. The policy is one layer of defence, not a sandbox. See
[SECURITY.md](SECURITY.md) for the other known limits.

## Install

Download the archive for your machine and `SHA256SUMS` from this repository's Releases page.

    sha256sum --check --ignore-missing SHA256SUMS     # macOS: shasum -a 256 <archive>
    tar -xzf hayboat-<version>-<os>-<arch>.tar.gz
    cd hayboat-<version>-<os>-<arch>
    sh install.sh

The installer needs no network and no root.

## Start

    hayboat models add http://10.0.0.5:8080    # your model server
    hayboat models                             # check that its models are found
    cd my-project
    hayboat

To run one task and exit: `hayboat run "fix the failing tests in tests/"`.

To allow another host: `hayboat network allow git.corp.local`.

The [user guide](docs/USER_GUIDE.md) covers everything else.

## What was removed from OpenCode

- Hosted model providers and their sign-in
- Sharing, remote access, pairing and push notifications
- Telemetry and web search
- Self-update
- Downloads at run time: ripgrep and the syntax grammars are inside the binary

## Platform status

| Platform | Built | Host names scanned | Run |
|---|---|---|---|
| Linux x86-64 | Yes | Yes | Yes, with a scripted model server |
| Linux ARM64 | Yes | Yes | Yes, one short task with a real model |
| macOS Apple silicon | Yes | Yes | Yes, one short task with a real model |
| macOS Intel | Yes | Yes | Yes, one prompt with a real model |

Releases are not signed yet.

## Check the claims yourself

- `hayboat network list` shows every allowed host and the setting that allows it.
- Refused connections are logged in `~/.local/share/hayboat/log/network-refused.log`.
- `tools/scan-hosts.sh` lists host names inside a binary and fails on any that is not reviewed.
- `tools/release.sh` runs the tests, then builds with outside connections refused. It needs
  a toolchain folder that is not in this repository; see
  [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md).

## Version numbers

`0.2.6.501` is built from OpenCode 2.6.5. The version is not OpenCode's own number.

## Licence

[Apache License 2.0](LICENSE). The parts that come from OpenCode stay under its
[MIT licence](hayboat/LICENSE). [NOTICE](NOTICE) lists the rest.
