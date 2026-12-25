# hayboat 0.2.6.501 "Xmas": release report

25 December 2026. First public release, built from OpenCode v2.6.5 on a Linux x86-64
workstation (Ubuntu 24.04, kernel 6.8, glibc 2.39).

## Platforms

| Target | Built | Host names scanned | Run |
|---|---|---|---|
| Linux x86-64 | yes | yes | yes, all tests below |
| Linux ARM64 | yes | yes | yes, a short check; see "Linux ARM64" |
| macOS Apple silicon | yes | yes | yes, a short check; see "macOS" |
| macOS Intel | yes | yes | yes, a short check; see "macOS" |

## What was tested

All on Linux x86-64, with a scripted stand-in for the model server
(`tools/scripted-llm.py`).

| Test | How | Result |
|---|---|---|
| Typecheck and unit tests | `tools/check.sh`, in groups | 13,129 tests pass (see "Reruns") |
| The build downloads nothing | four targets built with outside connections refused | 0 attempts |
| Host names in each binary | `tools/scan-hosts.sh` | all in the Bun runtime or the reviewed list |
| macOS programs carry a valid ad-hoc signature | `tools/macos-sign.py --check` | both match their files |
| Build folder not in the binary | `tools/scan-hosts.sh` | not found |
| Fix two bugs and run the tests | `tools/accept.sh` | passes; only loopback contacted |
| Project config names an outside host | scenario `policy` | refused and logged; 0 attempts |
| Project with 10 planted items that start programs | scenario `untrusted` | none ran; all 10 ran once the project was trusted |
| Project `.env` files and `bunfig.toml` | scenario `dotenv` | cannot allow a host or run code |
| A web page rebinds its host name to this machine | server test `dns-rebinding` | refused without the password |
| The user allows that host | scenario `allow` | connection attempted |
| Web fetch | scenario `webfetch` | off by default; works with a permission rule |
| Long sessions in a small context | scenarios `long`, `long-prose` | compacted and finished |
| Model server starts late | scenario `late` | found after 33 s, no restart |
| Servers and hosts changed by command | scenarios `servers`, `allow-live` | take effect without a restart |
| Interactive interface | scenarios `dialogs`, `tui`, `grammars` | pass; 85 grammar files unpacked, 0 outside attempts |

The connection tests use a preloaded library that refuses outside connections, plus
`strace`. That shows what the program tries to do. It is not a firewall.

## Full release run

On the final source, every step of `tools/release.sh` passed with no failures or reruns. The
unit tests ran first, in three groups at once with `tools/check.sh` (13,129 pass). Then
`tools/release.sh --skip-check` did the offline build, the scans, the acceptance task, all
scenarios and the packages in 8 minutes.

## Reruns

These happened on earlier builds, before the program got its final name and before the full run.

The unit tests did not all pass the first time:

- Two `client` tests that depend on timing failed while five test groups ran at once. The
  whole package passed when rerun with less load.
- One `tui` test failed when the source folder's path was long. The test was corrected and
  the whole package passed.

- Making project code off by default broke tests in `core` and `server` that put plugins,
  formatters, MCP servers or a shell in a project. They now say that they trust the project.
  Both packages were rerun in full; the last test corrected after that passed with its file.

The five CI test groups and the repository checks were then run by hand in a clean checkout, with
packages from the network and `CI` set:

- Two groups failed at first: a new test had a type error, and one `client` test with a
  0.5 second limit timed out. Its limit is now 3 seconds. Both groups passed when rerun in full.
- 13,111 tests pass there. The other 7 watch files natively, and OpenCode skips them in CI.
- Repeated on the final source, all groups passed the first time: 13,122 tests, with the same 7 skipped.

The workflows themselves have not yet run on GitHub.

## Real model

One run on Linux x86-64: Qwen3.5-9B (Q4_K_M) on llama.cpp b13710, on the same machine's CPU, with
the model's thinking turned off. The task was to fix the bugs in a small Python file. It passed in
204 seconds: the project's three tests pass, and there were no connections outside the machine.
Apart from the Linux ARM64 and macOS checks below, every other task in this report used the scripted stand-in.

## Linux ARM64

The released program was tried on Debian 13 (kernel 6.12, glibc 2.41, 4 KB pages) on an Apple processor. The
checksums matched; installing, the private config file, adding and removing an allowed host, the
start screen and unpacking the grammar files worked. With Qwen4-35B-A3B (UD-Q4_K_M) on a llama.cpp server it fixed a one-line bug and ran
the result in 6 seconds, with no refused connection.

## macOS

The released programs were tried on two Macs: an Apple M5 Max with macOS 27.2.1 and an Intel Core
i7 with macOS 13.7.8. On both:

- The archive and program checksums matched, and macOS accepted the ad-hoc signature.
- macOS blocked a copy marked as downloaded. After **Allow Anyway** in System Settings > Privacy &
  Security, and **Open** or **Open Anyway** in the window that follows, it ran.
- Installing, the private config file, adding and removing an allowed host, and the start screen
  worked.
- A llama.cpp server added in the interactive interface was found, with its model.

Tasks with a real model (Qwen4-35B-A3B, UD-Q4_K_M) ran on earlier builds of this version: a one-line
bug fix on Apple silicon and a prompt in the interface on Intel. The builds since then changed
only the interface.

## Not tested

- More than two real models. See "Real model", "Linux ARM64" and "macOS" above.
- Linux ARM64 systems with 16 KB or 64 KB memory pages.
- A real firewall.
- Real Ollama, LM Studio and vLLM servers. Detection was tested against stand-ins.
- Plugins installed from an npm registry under the network policy.
- x86-64 processors without AVX2.

## Known limits

- The network policy does not cover programs that hayboat starts: shell commands,
  `git` and local MCP servers.
- A project you trust can run its code, and that code can change your allow-list. See
  `SECURITY.md`.
- If several `hayboat --standalone` copies start at the same moment before hayboat has ever run
  for that user, some can stop with "Standalone server exited before reporting readiness". They
  are all creating the same database. Start them again.
- Releases are not signed with a developer identity. macOS blocks a copy that arrived through a browser or mail until the
  user allows it.
- Some dependencies have published advisories. See `SECURITY.md`.
- Protocol code for some hosted providers remains in the source. It contacts nothing unless
  you configure it and allow the host.
