# Security policy

## Report a vulnerability

Do not open a public issue. Use **Security → Report a vulnerability** on this repository's
GitHub page.

We aim to acknowledge a report within 72 hours, and ask for up to 90 days before public
disclosure.

If the problem is also in OpenCode, please report it to that project too.

## Supported versions

Only the latest release gets fixes. hayboat does not update itself: watch this
repository's releases.

## In scope

- Bypassing the network policy from inside the hayboat process
- A project you have not trusted running a program by being opened
- A project's settings widening the network policy
- Reaching the local background server without its password
- Secrets exposed in logs or files
- Tampered release files

## Known limits

These are documented behaviour, not vulnerabilities:

- **A project you trust can run its code.** After `hayboat trust add`, the project's
  plugins and MCP servers start without asking, and such code can change your allow-list.
- **The model can be misled.** Text in a project can persuade the model to run a command, and a
  project's config can set the permission rules for its tools. With `--auto` nothing asks first.
- **Programs that hayboat starts are not covered by the network policy.** That means
  shell commands, `git` and local MCP servers. Use a firewall to govern them.
- `"*"` in `network.allow` turns the policy off.
- `--auto` approves file edits and shell commands without asking.
- `models add --key` saves the key in plain text in your config. The file is private to your
  account; `network list` and `models servers` warn if that changes.
- Releases are not signed yet. `SHA256SUMS` detects a damaged download, not a forged one.

## Environment variables and `.env` files

`HAYBOAT_ALLOW_HOSTS` and `OPENCODE_CONFIG_DIR` in the process environment can widen
the policy. Release builds do not load a project's `.env` files or `bunfig.toml`; the scenario
`dotenv` in `tools/scenarios.sh` checks this.

## Dependencies

Most dependencies come from OpenCode v2.6.5, and some have published advisories. CI reports
them on every run without blocking. They are fixed by following OpenCode's releases, not one
by one. About half are in packages that are not part of the released program. Most of the rest
are in the code that installs plugins from an npm registry, which is refused by default.
